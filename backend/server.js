/**
 * BoiPoka Studio v13 — Secure Backend API Proxy & Production Static Server
 */

import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AiAbuseGuard,
  createAnonymousSessionMiddleware,
  parseAllowedModels
} from './middleware/abuseControl.js';
import { createAiRouter } from './routes/aiRoutes.js';
import { createAiProvider } from './services/providerRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

export function createApp(overrides = {}) {
  const app = express();
  const port = Number(overrides.port || process.env.PORT || 8787);
  app.set('trust proxy', Number(overrides.trustProxy ?? process.env.TRUST_PROXY ?? 1));

  const defaultOrigins = [
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:4173',
    'http://127.0.0.1:4173'
  ];
  const allowedOriginsRaw = overrides.allowedOrigins ?? process.env.ALLOWED_ORIGINS ?? '';
  const configuredOrigins = String(allowedOriginsRaw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedOrigins = Array.from(new Set([...defaultOrigins, ...configuredOrigins]));

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false
    })
  );

  app.use(
    cors((req, callback) => {
      const origin = req.header('Origin');
      const host = req.header('Host');
      const sameOriginHttp = host ? `http://${host}` : '';
      const sameOriginHttps = host ? `https://${host}` : '';
      if (
        !origin ||
        origin === sameOriginHttp ||
        origin === sameOriginHttps ||
        allowedOrigins.includes('*') ||
        allowedOrigins.includes(origin)
      ) {
        return callback(null, {
          origin: true,
          credentials: true,
          methods: ['GET', 'POST'],
          allowedHeaders: ['Content-Type']
        });
      }
      return callback(new Error('Origin not allowed by CORS policy'));
    })
  );

  const maxBodyKb = Math.max(8, Number(overrides.maxBodyKb ?? process.env.MAX_REQUEST_BODY_KB ?? 64) || 64);
  app.use('/api/ai/vision', express.json({ limit: '4mb' }));
  app.use(express.json({ limit: `${maxBodyKb}kb` }));

  const limiter = rateLimit({
    windowMs: Math.max(1000, Number(overrides.rateLimitWindowMs ?? process.env.RATE_LIMIT_WINDOW_MS ?? 60000) || 60000),
    max: Math.max(1, Number(overrides.rateLimitMax ?? process.env.RATE_LIMIT_MAX_REQUESTS ?? 30) || 30),
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path === '/health' || req.path === '/tts' || req.path === '/tts/voices',
    message: {
      ok: false,
      code: 'RATE_LIMIT_EXCEEDED',
      error: 'Too many AI requests from this IP. Please slow down and try again shortly.'
    }
  });

  const ttsLimiter = rateLimit({
    windowMs: 60000,
    max: Math.max(60, Number(overrides.ttsRateLimitMax ?? 180) || 180),
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      ok: false,
      code: 'TTS_RATE_LIMIT_EXCEEDED',
      error: 'Too many audio requests. Please wait a moment.'
    }
  });

  app.use('/api/tts', ttsLimiter);
  app.use('/api', limiter);
  app.use(
    '/api',
    createAnonymousSessionMiddleware({
      sessionSecret: overrides.sessionSecret
    })
  );

  const allowedModels = overrides.allowedModels instanceof Set
    ? overrides.allowedModels
    : parseAllowedModels(overrides.allowedModels);
  const abuseGuard = overrides.abuseGuard || new AiAbuseGuard(overrides.guardConfig || {});
  const providerEntry =
    overrides.providerEntry ||
    createAiProvider({
      allowedModels,
      maxOutputTokens: abuseGuard.maxOutputTokens
    });

  // Lightweight root health check for hosting probes & cold-start wake-up monitoring
  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      version: '13.0.0',
      provider: providerEntry.name,
      configured: providerEntry.service.isConfigured(),
      defaultModel: providerEntry.service.defaultModel,
      allowedModels: Array.from(allowedModels),
      limits: abuseGuard.getLimitsSummary()
    });
  });

  app.use('/api', createAiRouter(providerEntry, {
    abuseGuard,
    allowedModels,
    neuralTtsService: overrides.neuralTtsService
  }));

  // Serve built dist/ if present, otherwise serve root ES modules for local preview
  const distDir = path.join(projectRoot, 'dist');
  const staticDir = fs.existsSync(distDir) ? distDir : projectRoot;
  app.use(express.static(staticDir));

  // Global sanitized error handler (no credentials or raw stacks)
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({
        ok: false,
        code: 'PAYLOAD_TOO_LARGE',
        error: `Request body exceeds the maximum allowed size (${maxBodyKb} KB).`
      });
    }
    if (err instanceof SyntaxError && err?.status === 400 && 'body' in err) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_JSON',
        error: 'Malformed JSON request body.'
      });
    }
    const status = err?.status || (err?.message?.includes('CORS') ? 403 : 500);
    const code = status === 403 ? 'CORS_FORBIDDEN' : err?.code || 'SERVER_ERROR';
    const message =
      status === 403
        ? 'Request origin rejected by CORS.'
        : 'Request could not be processed.';
    return res.status(status).json({
      ok: false,
      code,
      error: message
    });
  });

  return { app, port, providerEntry, abuseGuard, allowedModels };
}

/**
 * Probe whether an active BoiPoka Studio server is already listening on the given port.
 * @param {number} port
 * @param {typeof fetch} [fetchImpl]
 */
export async function probeExistingBackend(port, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    for (const endpoint of [`http://127.0.0.1:${port}/health`, `http://127.0.0.1:${port}/api/health`]) {
      try {
        const res = await fetchImpl(endpoint, { signal: controller.signal });
        if (!res.ok) continue;
        const data = await res.json().catch(() => null);
        if (data && data.ok) return data;
      } catch {
        // Try next probe endpoint
      }
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Start the HTTP server with safe EADDRINUSE handling and graceful socket shutdown.
 */
export function startServer(overrides = {}) {
  const { app, port, providerEntry, abuseGuard } = createApp(overrides);
  const configured = providerEntry.service.isConfigured();
  const limits = abuseGuard.getLimitsSummary();
  const log = overrides.logger || console;

  const server = app.listen(port, () => {
    log.log(
      `[BoiPoka Studio v13 Backend] http://localhost:${port} | provider=${providerEntry.name} | keyConfigured=${configured} | defaultModel=${providerEntry.service.defaultModel} | sessionCap=${limits.sessionDailyCap}/day | globalCap=${limits.globalDailyRequestCap}/day`
    );
    if (!configured) {
      log.warn(
        '[BoiPoka Studio v13 Backend] WARNING: GEMINI_API_KEY is missing or placeholder. AI routes will return HTTP 503 until configured.'
      );
    }
  });

  server.on('error', async (err) => {
    if (err?.code === 'EADDRINUSE') {
      const existing = await probeExistingBackend(port, overrides.fetchImpl);
      if (existing) {
        log.error(
          `[BoiPoka Studio v13 Backend] Port ${port} is already in use by an active BoiPoka Studio server (version=${existing.version || 'unknown'}, provider=${existing.provider || 'unknown'}). Open http://localhost:${port} or stop the old server before restarting.`
        );
      } else {
        log.error(
          `[BoiPoka Studio v13 Backend] Port ${port} is already in use by another process.\n` +
            `  - Free the port (Windows CMD): for /f "tokens=5" %a in ('netstat -ano ^| findstr :${port} ^| findstr LISTENING') do taskkill /PID %a /F\n` +
            `  - Or start on another port: set PORT=${port + 1}&& npm start`
        );
      }
      if (typeof overrides.onPortInUse === 'function') {
        overrides.onPortInUse(err, existing);
      } else {
        process.exitCode = 1;
      }
      return;
    }

    log.error(`[BoiPoka Studio v13 Backend] Server error: ${err?.message || err}`);
    if (typeof overrides.onError === 'function') {
      overrides.onError(err);
    } else {
      process.exitCode = 1;
    }
  });

  if (overrides.registerSignalHandlers !== false) {
    const shutdown = () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 2000).unref();
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }

  return server;
}

// Start server when executed directly
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer();
}

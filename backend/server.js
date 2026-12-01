/**
 * BoiPoka Studio v9 — Secure Backend API Proxy & Production Static Server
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
  app.use(express.json({ limit: `${maxBodyKb}kb` }));

  const limiter = rateLimit({
    windowMs: Math.max(1000, Number(overrides.rateLimitWindowMs ?? process.env.RATE_LIMIT_WINDOW_MS ?? 60000) || 60000),
    max: Math.max(1, Number(overrides.rateLimitMax ?? process.env.RATE_LIMIT_MAX_REQUESTS ?? 30) || 30),
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path === '/health',
    message: {
      ok: false,
      code: 'RATE_LIMIT_EXCEEDED',
      error: 'Too many AI requests from this IP. Please slow down and try again shortly.'
    }
  });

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

  app.use('/api', createAiRouter(providerEntry, { abuseGuard, allowedModels }));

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

// Start server when executed directly
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { app, port, providerEntry, abuseGuard } = createApp();
  const configured = providerEntry.service.isConfigured();
  const limits = abuseGuard.getLimitsSummary();
  app.listen(port, () => {
    console.log(
      `[BoiPoka Studio v9 Backend] http://localhost:${port} | provider=${providerEntry.name} | keyConfigured=${configured} | defaultModel=${providerEntry.service.defaultModel} | sessionCap=${limits.sessionDailyCap}/day | globalCap=${limits.globalDailyRequestCap}/day`
    );
    if (!configured) {
      console.warn(
        '[BoiPoka Studio v9 Backend] WARNING: GEMINI_API_KEY is missing or placeholder. AI routes will return HTTP 503 until configured.'
      );
    }
  });
}

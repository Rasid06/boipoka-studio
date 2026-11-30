/**
 * BoiPoka Studio v7 — Secure Backend API Proxy & Production Static Server
 */

import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
  const allowedOriginsRaw = overrides.allowedOrigins || process.env.ALLOWED_ORIGINS || '';
  const configuredOrigins = allowedOriginsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedOrigins = Array.from(new Set([...defaultOrigins, ...configuredOrigins]));

  // Security headers (relaxed CSP only if serving inline CDN scripts in index.html)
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
          methods: ['GET', 'POST'],
          allowedHeaders: ['Content-Type']
        });
      }
      return callback(new Error('Origin not allowed by CORS policy'));
    })
  );

  const maxBodyKb = Number(process.env.MAX_REQUEST_BODY_KB || 256);
  app.use(express.json({ limit: `${maxBodyKb}kb` }));

  const limiter = rateLimit({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
    max: Number(process.env.RATE_LIMIT_MAX_REQUESTS || 40),
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      ok: false,
      code: 'RATE_LIMIT_EXCEEDED',
      error: 'Too many AI requests from this client. Please slow down and try again shortly.'
    }
  });

  app.use('/api', limiter);

  const providerEntry = overrides.providerEntry || createAiProvider();
  app.use('/api', createAiRouter(providerEntry));

  // Serve built dist/ if present, otherwise serve root ES modules for local preview
  const distDir = path.join(projectRoot, 'dist');
  const staticDir = fs.existsSync(distDir) ? distDir : projectRoot;
  app.use(express.static(staticDir));

  // Global sanitized error handler
  app.use((err, _req, res, _next) => {
    const status = err?.status || (err?.message?.includes('CORS') ? 403 : 500);
    res.status(status).json({
      ok: false,
      code: 'SERVER_ERROR',
      error: status === 403 ? 'Request origin rejected by CORS.' : 'Request could not be processed.'
    });
  });

  return { app, port };
}

// Start server when executed directly
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { app, port } = createApp();
  app.listen(port, () => {
    console.log(`[BoiPoka Studio v7 Backend] Listening on http://localhost:${port}`);
  });
}

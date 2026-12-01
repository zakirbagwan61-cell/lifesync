// Builds the Express app around a data store. It does not open a port, so tests can use it.
import cors from 'cors';
import express from 'express';
import { createErrorHandler, notFound } from './middleware/errorHandler.js';
import { createRateLimits } from './middleware/rateLimits.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createHealthRouter } from './routes/healthRoutes.js';
import { createAuthService } from './services/authService.js';
import { createPasswordHasher } from './utils/passwords.js';
import { createTokenService } from './utils/tokens.js';

// `clock`, `hashRounds` and `rateLimits` exist so that tests can control them.
export function createApp({
  store,
  jwtSecret,
  corsOrigins = [],
  logger = console,
  showStack = false,
  clock,
  hashRounds,
  rateLimits,
} = {}) {
  if (!store) throw new TypeError('createApp needs a data store.');

  const authService = createAuthService({
    store,
    tokens: createTokenService({ secret: jwtSecret, clock }),
    passwords: createPasswordHasher({ rounds: hashRounds }),
  });

  const app = express();
  app.disable('x-powered-by');

  // Only the listed browser origins may read responses. No cookies are allowed.
  app.use(cors({ origin: corsOrigins }));
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', createHealthRouter(store));
  app.use(
    '/api/auth',
    createAuthRouter({ authService, rateLimits: createRateLimits(rateLimits) }),
  );

  // These two must stay last.
  app.use(notFound);
  app.use(createErrorHandler({ logger, showStack }));

  return app;
}

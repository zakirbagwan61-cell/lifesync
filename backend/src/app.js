// Builds the Express app around a data store. It does not open a port, so tests can use it.
import cors from 'cors';
import express from 'express';
import { createErrorHandler, notFound } from './middleware/errorHandler.js';
import { createHealthRouter } from './routes/healthRoutes.js';

export function createApp({ store, corsOrigins = [], logger = console, showStack = false } = {}) {
  if (!store) throw new TypeError('createApp needs a data store.');

  const app = express();
  app.disable('x-powered-by');

  // Only the listed browser origins may read responses. No cookies are allowed.
  app.use(cors({ origin: corsOrigins }));
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', createHealthRouter(store));

  // These two must stay last.
  app.use(notFound);
  app.use(createErrorHandler({ logger, showStack }));

  return app;
}

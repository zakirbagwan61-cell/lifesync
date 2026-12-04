// Builds the Express app around a data store. It does not open a port, so tests can use it.
import cors from 'cors';
import express from 'express';
import { createAuthenticate } from './middleware/authenticate.js';
import { createErrorHandler, notFound } from './middleware/errorHandler.js';
import { createRateLimits } from './middleware/rateLimits.js';
import { REQUEST_ID_HEADER, createRequestLog } from './middleware/requestLog.js';
import { createSecurityHeaders } from './middleware/securityHeaders.js';
import { createActivityRouter } from './routes/activityRoutes.js';
import { createAppointmentRouter } from './routes/appointmentRoutes.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createBillRouter } from './routes/billRoutes.js';
import { createCalendarRouter } from './routes/calendarRoutes.js';
import { createDashboardRouter } from './routes/dashboardRoutes.js';
import { createDataRouter } from './routes/dataRoutes.js';
import { createDocumentRouter } from './routes/documentRoutes.js';
import { createHealthRouter } from './routes/healthRoutes.js';
import { createReminderRouter } from './routes/reminderRoutes.js';
import { createSearchRouter } from './routes/searchRoutes.js';
import { createSubscriptionRouter } from './routes/subscriptionRoutes.js';
import { createTaskRouter } from './routes/taskRoutes.js';
import { createActivityService } from './services/activityService.js';
import { createAppointmentService } from './services/appointmentService.js';
import { createAuthService } from './services/authService.js';
import { createBillService } from './services/billService.js';
import { createCalendarService } from './services/calendarService.js';
import { createDashboardService } from './services/dashboardService.js';
import { createDataService } from './services/dataService.js';
import { createDocumentService } from './services/documentService.js';
import { createSubscriptionService } from './services/subscriptionService.js';
import { createReminderService } from './services/reminderService.js';
import { createSearchService } from './services/searchService.js';
import { createTaskService } from './services/taskService.js';
import { createEventLog } from './utils/logger.js';
import { createPasswordHasher } from './utils/passwords.js';
import { createRecordLimits } from './utils/recordLimits.js';
import { createTokenService } from './utils/tokens.js';

// So that a browser frontend can tell how long to wait after "too many attempts", and can quote the
// ID of a request that went wrong.
const EXPOSED_HEADERS = ['RateLimit', 'RateLimit-Policy', 'Retry-After', REQUEST_ID_HEADER];

// `logger.error(line)` receives unexpected errors. `eventSink(line)` receives the request and security
// log; without it that log is off.
// `clock`, `hashRounds`, `rateLimits` and `recordLimits` exist so that tests can control them.
export function createApp({
  store,
  jwtSecret,
  corsOrigins = [],
  logger = console,
  eventSink,
  showStack = false,
  production = false,
  clock,
  hashRounds,
  rateLimits,
  recordLimits,
} = {}) {
  if (!store) throw new TypeError('createApp needs a data store.');

  const authService = createAuthService({
    store,
    tokens: createTokenService({ secret: jwtSecret, clock }),
    passwords: createPasswordHasher({ rounds: hashRounds }),
  });
  const authenticate = createAuthenticate(authService);
  const activity = createActivityService({ store, clock });
  const records = { store, activity, clock, recordLimits: createRecordLimits(recordLimits) };
  const billService = createBillService(records);
  const documentService = createDocumentService(records);
  const subscriptionService = createSubscriptionService(records);
  const taskService = createTaskService(records);
  const appointmentService = createAppointmentService(records);
  const reminderService = createReminderService({ store, clock });
  const dashboardService = createDashboardService({ store, activity, clock });
  const calendarService = createCalendarService({ store, clock });
  const searchService = createSearchService({ store });
  const dataService = createDataService({ store, authService, clock });
  const limits = createRateLimits(rateLimits, { logger });
  const eventLog = eventSink && createEventLog({ write: eventSink });

  const app = express();
  app.disable('x-powered-by');

  // First, so that every request gets an ID and is logged, including those refused below.
  app.use(createRequestLog(eventLog));
  // Early, so that every answer carries them, errors and preflight answers included.
  app.use(createSecurityHeaders({ production }));
  // Only the listed browser origins may read responses. No cookies are allowed.
  app.use(cors({ origin: corsOrigins, exposedHeaders: EXPOSED_HEADERS }));
  // Health comes before the general limit, so that monitoring is never refused.
  app.use('/api/health', createHealthRouter(store));
  // Counted before any body is read. Preflight requests have already been answered by CORS.
  app.use('/api', limits.api);
  // Data management comes first because it reads its own bodies: import accepts a larger one.
  app.use('/api/data', createDataRouter({ dataService, authenticate, rateLimits: limits }));
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/auth', createAuthRouter({ authService, rateLimits: limits }));
  app.use('/api/bills', createBillRouter({ billService, authenticate }));
  app.use('/api/documents', createDocumentRouter({ documentService, authenticate }));
  app.use(
    '/api/subscriptions',
    createSubscriptionRouter({ subscriptionService, authenticate }),
  );
  app.use('/api/tasks', createTaskRouter({ taskService, authenticate }));
  app.use(
    '/api/appointments',
    createAppointmentRouter({ appointmentService, authenticate }),
  );
  app.use('/api/activity', createActivityRouter({ activity, authenticate }));
  app.use('/api/reminders', createReminderRouter({ reminderService, authenticate }));
  app.use('/api/dashboard', createDashboardRouter({ dashboardService, authenticate }));
  app.use('/api/calendar', createCalendarRouter({ calendarService, authenticate }));
  app.use('/api/search', createSearchRouter({ searchService, authenticate }));

  // These two must stay last.
  app.use(notFound);
  app.use(createErrorHandler({ logger, showStack }));

  return app;
}

// Every route the API declares, read from the routers themselves, so that tests can check nothing
// has been left out. A new router must be added to MOUNTS: countMountedRouters() shows if it is not.
import { createActivityRouter } from '../src/routes/activityRoutes.js';
import { createAppointmentRouter } from '../src/routes/appointmentRoutes.js';
import { createAuthRouter } from '../src/routes/authRoutes.js';
import { createBillRouter } from '../src/routes/billRoutes.js';
import { createCalendarRouter } from '../src/routes/calendarRoutes.js';
import { createDashboardRouter } from '../src/routes/dashboardRoutes.js';
import { createDataRouter } from '../src/routes/dataRoutes.js';
import { createDocumentRouter } from '../src/routes/documentRoutes.js';
import { createHealthRouter } from '../src/routes/healthRoutes.js';
import { createReminderRouter } from '../src/routes/reminderRoutes.js';
import { createSearchRouter } from '../src/routes/searchRoutes.js';
import { createSubscriptionRouter } from '../src/routes/subscriptionRoutes.js';
import { createTaskRouter } from '../src/routes/taskRoutes.js';

// The routers are only built to be read, so everything they are given does nothing.
const pass = (_req, _res, next) => next();
const stub = new Proxy({}, { get: () => pass });
const options = new Proxy(
  {},
  { get: (_target, name) => (name === 'authenticate' ? pass : stub) },
);

const MOUNTS = [
  ['/api/health', () => createHealthRouter(stub)],
  ['/api/data', () => createDataRouter(options)],
  ['/api/auth', () => createAuthRouter(options)],
  ['/api/bills', () => createBillRouter(options)],
  ['/api/documents', () => createDocumentRouter(options)],
  ['/api/subscriptions', () => createSubscriptionRouter(options)],
  ['/api/tasks', () => createTaskRouter(options)],
  ['/api/appointments', () => createAppointmentRouter(options)],
  ['/api/activity', () => createActivityRouter(options)],
  ['/api/reminders', () => createReminderRouter(options)],
  ['/api/dashboard', () => createDashboardRouter(options)],
  ['/api/calendar', () => createCalendarRouter(options)],
  ['/api/search', () => createSearchRouter(options)],
];

export const MOUNT_COUNT = MOUNTS.length;

export const countMountedRouters = (app) =>
  app.router.stack.filter((layer) => Array.isArray(layer.handle?.stack)).length;

// Such as "GET /api/bills/:id". A router's own "/" is its mount path.
export function declaredRoutes() {
  return MOUNTS.flatMap(([base, build]) =>
    build()
      .stack.filter((layer) => layer.route)
      .flatMap(({ route }) =>
        Object.keys(route.methods).map(
          (method) => `${method.toUpperCase()} ${base}${route.path === '/' ? '' : route.path}`,
        ),
      ),
  );
}

// The routes that need no login.
export const PUBLIC_ROUTES = ['GET /api/health', 'POST /api/auth/register', 'POST /api/auth/login'];

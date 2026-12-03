import { Router } from 'express';
import { createCalendarController } from '../controllers/calendarController.js';
import { validate } from '../middleware/validate.js';
import { calendarQuery } from '../validation/calendarSchemas.js';

export function createCalendarRouter({ calendarService, authenticate }) {
  const router = Router();
  const controller = createCalendarController(calendarService);

  // Every route here requires a login.
  router.use(authenticate);

  router.get('/', validate({ query: calendarQuery }), controller.events);

  return router;
}

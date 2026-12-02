import { Router } from 'express';
import { createReminderController } from '../controllers/reminderController.js';
import { validate } from '../middleware/validate.js';
import {
  noQuery,
  reminderQuery,
  snoozeBody,
  snoozeParams,
} from '../validation/reminderSchemas.js';

export function createReminderRouter({ reminderService, authenticate }) {
  const router = Router();
  const controller = createReminderController(reminderService);

  // Reminders are personal, so nothing may cache them. Every route here requires a login.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(authenticate);

  router.get('/', validate({ query: reminderQuery }), controller.list);
  router.get('/attention', validate({ query: reminderQuery }), controller.attention);
  router.get('/snoozes', validate({ query: noQuery }), controller.listSnoozes);
  router.put(
    '/snoozes/:reminderId',
    validate({ params: snoozeParams, body: snoozeBody }),
    controller.snooze,
  );
  router.delete('/snoozes/:reminderId', validate({ params: snoozeParams }), controller.unsnooze);

  return router;
}

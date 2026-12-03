import { Router } from 'express';
import { createReminderController } from '../controllers/reminderController.js';
import { validate } from '../middleware/validate.js';
import { reminderQuery, snoozeBody, snoozeParams } from '../validation/reminderSchemas.js';

export function createReminderRouter({ reminderService, authenticate }) {
  const router = Router();
  const controller = createReminderController(reminderService);

  // Every route here requires a login.
  router.use(authenticate);

  router.get('/', validate({ query: reminderQuery }), controller.list);
  router.get('/attention', validate({ query: reminderQuery }), controller.attention);
  router.get('/snoozes', validate(), controller.listSnoozes);
  router.put(
    '/snoozes/:reminderId',
    validate({ params: snoozeParams, body: snoozeBody }),
    controller.snooze,
  );
  router.delete('/snoozes/:reminderId', validate({ params: snoozeParams }), controller.unsnooze);

  return router;
}

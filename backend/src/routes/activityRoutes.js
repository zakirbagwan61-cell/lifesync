import { Router } from 'express';
import { createActivityController } from '../controllers/activityController.js';
import { validate } from '../middleware/validate.js';
import { activityListQuery } from '../validation/activitySchemas.js';

export function createActivityRouter({ activity, authenticate }) {
  const router = Router();
  const controller = createActivityController(activity);

  // Every route here requires a login.
  router.use(authenticate);

  router.get('/', validate({ query: activityListQuery }), controller.list);
  router.delete('/', validate(), controller.clear);

  return router;
}

import { Router } from 'express';
import { createActivityController } from '../controllers/activityController.js';
import { validate } from '../middleware/validate.js';
import { activityListQuery, noQuery } from '../validation/activitySchemas.js';

export function createActivityRouter({ activity, authenticate }) {
  const router = Router();
  const controller = createActivityController(activity);

  // The history is personal, so nothing may cache it. Every route here requires a login.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(authenticate);

  router.get('/', validate({ query: activityListQuery }), controller.list);
  router.delete('/', validate({ query: noQuery }), controller.clear);

  return router;
}

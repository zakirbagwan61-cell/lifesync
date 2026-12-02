import { Router } from 'express';
import { createSubscriptionController } from '../controllers/subscriptionController.js';
import { validate } from '../middleware/validate.js';
import {
  createSubscriptionBody,
  emptyBody,
  subscriptionListQuery,
  subscriptionParams,
  updateSubscriptionBody,
} from '../validation/subscriptionSchemas.js';

export function createSubscriptionRouter({ subscriptionService, authenticate }) {
  const router = Router();
  const controller = createSubscriptionController(subscriptionService);

  // Subscriptions are personal, so nothing may cache them. Every route here requires a login.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(authenticate);

  // For actions that take no input: a missing body is fine, any field in it is rejected.
  const noInput = [
    (req, _res, next) => {
      req.body ??= {};
      next();
    },
    validate({ params: subscriptionParams, body: emptyBody }),
  ];

  router.get('/', validate({ query: subscriptionListQuery }), controller.list);
  router.post('/', validate({ body: createSubscriptionBody }), controller.create);
  // Must come before "/:id", or "summary" would be read as a subscription id.
  router.get('/summary', validate({ query: emptyBody }), controller.summary);
  router.get('/:id', validate({ params: subscriptionParams }), controller.get);
  router.patch(
    '/:id',
    validate({ params: subscriptionParams, body: updateSubscriptionBody }),
    controller.update,
  );
  router.delete('/:id', validate({ params: subscriptionParams }), controller.remove);
  router.patch('/:id/renew', noInput, controller.renew);

  return router;
}

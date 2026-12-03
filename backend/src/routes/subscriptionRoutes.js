import { Router } from 'express';
import { createSubscriptionController } from '../controllers/subscriptionController.js';
import { validate } from '../middleware/validate.js';
import {
  createSubscriptionBody,
  subscriptionListQuery,
  subscriptionParams,
  updateSubscriptionBody,
} from '../validation/subscriptionSchemas.js';

export function createSubscriptionRouter({ subscriptionService, authenticate }) {
  const router = Router();
  const controller = createSubscriptionController(subscriptionService);

  // Every route here requires a login.
  router.use(authenticate);

  router.get('/', validate({ query: subscriptionListQuery }), controller.list);
  router.post('/', validate({ body: createSubscriptionBody }), controller.create);
  // Must come before "/:id", or "summary" would be read as a subscription id.
  router.get('/summary', validate(), controller.summary);
  router.get('/:id', validate({ params: subscriptionParams }), controller.get);
  router.patch(
    '/:id',
    validate({ params: subscriptionParams, body: updateSubscriptionBody }),
    controller.update,
  );
  router.delete('/:id', validate({ params: subscriptionParams }), controller.remove);
  router.patch('/:id/renew', validate({ params: subscriptionParams }), controller.renew);

  return router;
}

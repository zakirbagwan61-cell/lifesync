import { Router } from 'express';
import { createBillController } from '../controllers/billController.js';
import { validate } from '../middleware/validate.js';
import {
  billHistoryQuery,
  billListQuery,
  billParams,
  createBillBody,
  updateBillBody,
} from '../validation/billSchemas.js';

export function createBillRouter({ billService, authenticate }) {
  const router = Router();
  const controller = createBillController(billService);

  // Every route here requires a login.
  router.use(authenticate);

  router.get('/', validate({ query: billListQuery }), controller.list);
  router.post('/', validate({ body: createBillBody }), controller.create);
  // Must come before "/:id", or "history" would be read as a bill id.
  router.get('/history', validate({ query: billHistoryQuery }), controller.history);
  router.get('/:id', validate({ params: billParams }), controller.get);
  router.patch('/:id', validate({ params: billParams, body: updateBillBody }), controller.update);
  router.delete('/:id', validate({ params: billParams }), controller.remove);
  router.patch('/:id/pay', validate({ params: billParams }), controller.pay);
  router.patch('/:id/reopen', validate({ params: billParams }), controller.reopen);

  return router;
}

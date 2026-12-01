import { Router } from 'express';
import { createBillController } from '../controllers/billController.js';
import { validate } from '../middleware/validate.js';
import {
  billHistoryQuery,
  billListQuery,
  billParams,
  createBillBody,
  emptyBody,
  updateBillBody,
} from '../validation/billSchemas.js';

export function createBillRouter({ billService, authenticate }) {
  const router = Router();
  const controller = createBillController(billService);

  // Bills are personal, so nothing may cache them. Every route here requires a login.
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
    validate({ params: billParams, body: emptyBody }),
  ];

  router.get('/', validate({ query: billListQuery }), controller.list);
  router.post('/', validate({ body: createBillBody }), controller.create);
  // Must come before "/:id", or "history" would be read as a bill id.
  router.get('/history', validate({ query: billHistoryQuery }), controller.history);
  router.get('/:id', validate({ params: billParams }), controller.get);
  router.patch('/:id', validate({ params: billParams, body: updateBillBody }), controller.update);
  router.delete('/:id', validate({ params: billParams }), controller.remove);
  router.patch('/:id/pay', noInput, controller.pay);
  router.patch('/:id/reopen', noInput, controller.reopen);

  return router;
}

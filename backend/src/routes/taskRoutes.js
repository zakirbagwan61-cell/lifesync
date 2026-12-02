import { Router } from 'express';
import { createTaskController } from '../controllers/taskController.js';
import { validate } from '../middleware/validate.js';
import {
  createTaskBody,
  emptyBody,
  taskListQuery,
  taskParams,
  updateTaskBody,
} from '../validation/taskSchemas.js';

export function createTaskRouter({ taskService, authenticate }) {
  const router = Router();
  const controller = createTaskController(taskService);

  // Tasks are personal, so nothing may cache them. Every route here requires a login.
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
    validate({ params: taskParams, body: emptyBody }),
  ];

  router.get('/', validate({ query: taskListQuery }), controller.list);
  router.post('/', validate({ body: createTaskBody }), controller.create);
  router.get('/:id', validate({ params: taskParams }), controller.get);
  router.patch('/:id', validate({ params: taskParams, body: updateTaskBody }), controller.update);
  router.delete('/:id', validate({ params: taskParams }), controller.remove);
  router.patch('/:id/complete', noInput, controller.complete);
  router.patch('/:id/reopen', noInput, controller.reopen);

  return router;
}

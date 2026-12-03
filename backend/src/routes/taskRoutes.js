import { Router } from 'express';
import { createTaskController } from '../controllers/taskController.js';
import { validate } from '../middleware/validate.js';
import {
  createTaskBody,
  taskListQuery,
  taskParams,
  updateTaskBody,
} from '../validation/taskSchemas.js';

export function createTaskRouter({ taskService, authenticate }) {
  const router = Router();
  const controller = createTaskController(taskService);

  // Every route here requires a login.
  router.use(authenticate);

  router.get('/', validate({ query: taskListQuery }), controller.list);
  router.post('/', validate({ body: createTaskBody }), controller.create);
  router.get('/:id', validate({ params: taskParams }), controller.get);
  router.patch('/:id', validate({ params: taskParams, body: updateTaskBody }), controller.update);
  router.delete('/:id', validate({ params: taskParams }), controller.remove);
  router.patch('/:id/complete', validate({ params: taskParams }), controller.complete);
  router.patch('/:id/reopen', validate({ params: taskParams }), controller.reopen);

  return router;
}

// Task routes: pass checked input to the service and shape the response.
// The owner always comes from req.user and req.session, which are set by authentication.
import { listPage } from '../utils/pagination.js';

export function createTaskController(taskService) {
  const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

  return {
    async list(req, res) {
      const page = await listPage('tasks', req.validated.query, (filters) =>
        taskService.list(req.user, filters),
      );
      send(res, page);
    },
    async get(req, res) {
      send(res, { task: await taskService.get(req.user, req.validated.params.id) });
    },
    async create(req, res) {
      send(res, { task: await taskService.create(req.session, req.validated.body) }, 201);
    },
    async update(req, res) {
      const { params, body } = req.validated;
      send(res, { task: await taskService.update(req.session, params.id, body) });
    },
    async remove(req, res) {
      const deletedTaskId = await taskService.remove(req.session, req.validated.params.id);
      send(res, { deletedTaskId });
    },
    async complete(req, res) {
      send(res, { task: await taskService.complete(req.session, req.validated.params.id) });
    },
    async reopen(req, res) {
      send(res, { task: await taskService.reopen(req.session, req.validated.params.id) });
    },
  };
}

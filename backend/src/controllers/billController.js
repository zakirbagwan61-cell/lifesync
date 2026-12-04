// Bill routes: pass checked input to the service and shape the response.
// The owner always comes from req.user and req.session, which are set by authentication.
import { listPage } from '../utils/pagination.js';

export function createBillController(billService) {
  const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

  return {
    async list(req, res) {
      const page = await listPage('bills', req.validated.query, (filters) =>
        billService.list(req.user, filters),
      );
      send(res, page);
    },
    async history(req, res) {
      const page = await listPage('bills', req.validated.query, (filters) =>
        billService.history(req.user, filters),
      );
      send(res, page);
    },
    async get(req, res) {
      send(res, { bill: await billService.get(req.user, req.validated.params.id) });
    },
    async create(req, res) {
      send(res, { bill: await billService.create(req.session, req.validated.body) }, 201);
    },
    async update(req, res) {
      const { params, body } = req.validated;
      send(res, { bill: await billService.update(req.session, params.id, body) });
    },
    async remove(req, res) {
      const deletedBillId = await billService.remove(req.session, req.validated.params.id);
      send(res, { deletedBillId });
    },
    async pay(req, res) {
      send(res, await billService.pay(req.session, req.validated.params.id));
    },
    async reopen(req, res) {
      send(res, await billService.reopen(req.session, req.validated.params.id));
    },
  };
}

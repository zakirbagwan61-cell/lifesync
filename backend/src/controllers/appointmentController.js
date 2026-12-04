// Appointment routes: pass checked input to the service and shape the response.
// The owner always comes from req.user and req.session, which are set by authentication.
import { listPage } from '../utils/pagination.js';

export function createAppointmentController(appointmentService) {
  const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

  return {
    async list(req, res) {
      const page = await listPage('appointments', req.validated.query, (filters) =>
        appointmentService.list(req.user, filters),
      );
      send(res, page);
    },
    async get(req, res) {
      const id = req.validated.params.id;
      send(res, { appointment: await appointmentService.get(req.user, id) });
    },
    async create(req, res) {
      const appointment = await appointmentService.create(req.session, req.validated.body);
      send(res, { appointment }, 201);
    },
    async update(req, res) {
      const { params, body } = req.validated;
      send(res, { appointment: await appointmentService.update(req.session, params.id, body) });
    },
    async remove(req, res) {
      const id = await appointmentService.remove(req.session, req.validated.params.id);
      send(res, { deletedAppointmentId: id });
    },
    async complete(req, res) {
      const id = req.validated.params.id;
      send(res, { appointment: await appointmentService.complete(req.session, id) });
    },
    async reopen(req, res) {
      const id = req.validated.params.id;
      send(res, { appointment: await appointmentService.reopen(req.session, id) });
    },
  };
}

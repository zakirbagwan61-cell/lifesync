import { Router } from 'express';
import { createAppointmentController } from '../controllers/appointmentController.js';
import { validate } from '../middleware/validate.js';
import {
  appointmentListQuery,
  appointmentParams,
  createAppointmentBody,
  emptyBody,
  updateAppointmentBody,
} from '../validation/appointmentSchemas.js';

export function createAppointmentRouter({ appointmentService, authenticate }) {
  const router = Router();
  const controller = createAppointmentController(appointmentService);

  // Appointments are personal, so nothing may cache them. Every route here requires a login.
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
    validate({ params: appointmentParams, body: emptyBody }),
  ];

  router.get('/', validate({ query: appointmentListQuery }), controller.list);
  router.post('/', validate({ body: createAppointmentBody }), controller.create);
  router.get('/:id', validate({ params: appointmentParams }), controller.get);
  router.patch(
    '/:id',
    validate({ params: appointmentParams, body: updateAppointmentBody }),
    controller.update,
  );
  router.delete('/:id', validate({ params: appointmentParams }), controller.remove);
  router.patch('/:id/complete', noInput, controller.complete);
  router.patch('/:id/reopen', noInput, controller.reopen);

  return router;
}

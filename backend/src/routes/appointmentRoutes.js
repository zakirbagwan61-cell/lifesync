import { Router } from 'express';
import { createAppointmentController } from '../controllers/appointmentController.js';
import { validate } from '../middleware/validate.js';
import {
  appointmentListQuery,
  appointmentParams,
  createAppointmentBody,
  updateAppointmentBody,
} from '../validation/appointmentSchemas.js';

export function createAppointmentRouter({ appointmentService, authenticate }) {
  const router = Router();
  const controller = createAppointmentController(appointmentService);

  // Every route here requires a login.
  router.use(authenticate);

  router.get('/', validate({ query: appointmentListQuery }), controller.list);
  router.post('/', validate({ body: createAppointmentBody }), controller.create);
  router.get('/:id', validate({ params: appointmentParams }), controller.get);
  router.patch(
    '/:id',
    validate({ params: appointmentParams, body: updateAppointmentBody }),
    controller.update,
  );
  router.delete('/:id', validate({ params: appointmentParams }), controller.remove);
  router.patch('/:id/complete', validate({ params: appointmentParams }), controller.complete);
  router.patch('/:id/reopen', validate({ params: appointmentParams }), controller.reopen);

  return router;
}

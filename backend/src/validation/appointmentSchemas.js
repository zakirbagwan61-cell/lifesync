// Input rules for appointments, matching the frontend's appointment form.
import { z } from 'zod';
import { oneOf, optionalText, requiredDate, requiredText, timeOfDay } from './fields.js';
import { paginationFields } from './paginationFields.js';

// "pending" means every unfinished appointment, including overdue ones.
export const APPOINTMENT_STATUS_FILTERS = ['pending', 'overdue', 'completed'];

const title = requiredText('Appointment', 100);
const date = requiredDate('Date');
const time = timeOfDay('Time');
const location = optionalText('Location', 100);

// completed and the owner are set by the server, so strictObject rejects them.
export const createAppointmentBody = z.strictObject({
  title,
  date,
  time,
  location: location.default(''),
});

export const updateAppointmentBody = z
  .strictObject({
    title: title.optional(),
    date: date.optional(),
    time: time.optional(),
    location: location.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export const appointmentParams = z.strictObject({
  id: z.string().min(1).max(100, 'Appointment id is too long'),
});

export const appointmentListQuery = z.strictObject({
  status: oneOf('Status', APPOINTMENT_STATUS_FILTERS).optional(),
  ...paginationFields,
});

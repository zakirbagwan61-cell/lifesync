// Input rules for reminders and snoozes, matching the frontend's snooze choices.
import { z } from 'zod';
import { REMINDER_KINDS, SNOOZE_DAYS } from '../utils/reminders.js';
import { oneOf } from './fields.js';

export const reminderQuery = z.strictObject({ kind: oneOf('Kind', REMINDER_KINDS).optional() });

export const noQuery = z.strictObject({});

// "bill-123": the kind, a dash, then the id of the item.
export const snoozeParams = z.strictObject({
  reminderId: z
    .string()
    .max(150, 'Reminder id is too long')
    .regex(/^(bill|document|subscription|task|appointment)-.+$/, 'Reminder id is not valid'),
});

const daysMessage = `Days must be one of: ${SNOOZE_DAYS.join(', ')}`;

export const snoozeBody = z.strictObject({
  days: z
    .number({
      error: (issue) => (issue.input === undefined ? 'Days is required' : daysMessage),
    })
    .refine((days) => SNOOZE_DAYS.includes(days), daysMessage),
});

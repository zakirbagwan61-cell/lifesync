// Input rules for data management. Imported records follow the same rules as the forms: they reuse
// each module's "create" rules, plus the ID and state that LocalStorage records carry.
import { z } from 'zod';
import { ACTIVITY_ACTIONS, ACTIVITY_TYPES, MAX_ACTIVITY } from '../services/activityService.js';
import { parseDateOnly } from '../utils/dates.js';
import { createAppointmentBody } from './appointmentSchemas.js';
import { deleteAccountBody } from './authSchemas.js';
import { createBillBody } from './billSchemas.js';
import { createDocumentBody } from './documentSchemas.js';
import { flag, oneOf, requiredDate, requiredText } from './fields.js';
import { snoozeParams } from './reminderSchemas.js';
import { createSubscriptionBody } from './subscriptionSchemas.js';
import { createTaskBody } from './taskSchemas.js';

export const IMPORT_VERSION = 1;
export const MAX_IMPORT_RECORDS = 1000; // per list
export const MAX_IMPORT_SNOOZES = 5000;
export const MAX_ACTIVITY_TITLE = 200;

// Sample data takes no input.
export const noInputBody = z.strictObject({});

// Reset is confirmed with the password, exactly like deleting the account.
export const resetBody = deleteAccountBody;

const ID_MESSAGE = 'Id must be text or a number';

// An ID from LocalStorage. Numbers are accepted and compared as text.
const sourceId = z
  .union([z.string().min(1).max(100), z.number()], {
    error: (issue) => (issue.input === undefined ? 'Id is required' : ID_MESSAGE),
  })
  .transform(String);

const paidDate = requiredDate('Paid date').nullable().optional();
const completedDate = requiredDate('Completion date').nullable().optional();

// A finished item must say when it was finished, and an unfinished one must not.
function checkStateDate(context, finished, date, path, messages) {
  if (finished && !date) context.addIssue({ code: 'custom', path, message: messages.missing });
  if (!finished && date) context.addIssue({ code: 'custom', path, message: messages.unexpected });
}

const bill = createBillBody
  .extend({ id: sourceId, status: oneOf('Status', ['pending', 'paid']), paidAt: paidDate })
  .superRefine(({ status, paidAt }, context) => {
    checkStateDate(context, status === 'paid', paidAt, ['paidAt'], {
      missing: 'A paid bill needs a paid date',
      unexpected: 'A pending bill cannot have a paid date',
    });
  });

// safeExtend keeps the check that the expiry date is not before the issue date.
const document = createDocumentBody.safeExtend({ id: sourceId });

const subscription = createSubscriptionBody.extend({ id: sourceId });

const task = createTaskBody
  .extend({ id: sourceId, completed: flag('Completed'), completedAt: completedDate })
  .superRefine(({ completed, completedAt }, context) => {
    checkStateDate(context, completed === true, completedAt, ['completedAt'], {
      missing: 'A completed task needs a completion date',
      unexpected: 'A pending task cannot have a completion date',
    });
  });

const appointment = createAppointmentBody.extend({ id: sourceId, completed: flag('Completed') });

const activityEntry = z.strictObject({
  id: sourceId.optional(),
  type: oneOf('Activity type', ACTIVITY_TYPES),
  action: oneOf('Action', ACTIVITY_ACTIONS),
  title: requiredText('Title', MAX_ACTIVITY_TITLE),
  itemId: sourceId.nullable().optional(),
  timestamp: z.iso.datetime({ error: 'Timestamp must be a date and time' }),
});

// The length is checked first, so an oversized list is refused without checking every item.
const list = (label, item, max) =>
  z
    .array(z.unknown(), { error: `${label} must be a list` })
    .max(max, `${label} cannot have more than ${max} entries`)
    .pipe(z.array(item));

function checkUniqueIds(records, context) {
  const seen = new Set();
  records.forEach(({ id }, index) => {
    if (seen.has(id)) {
      context.addIssue({ code: 'custom', path: [index, 'id'], message: 'Id is used more than once' });
    }
    seen.add(id);
  });
}

const records = (label, item) =>
  list(label, item, MAX_IMPORT_RECORDS).superRefine(checkUniqueIds).default([]);

// Snoozes are saved as { "bill-123": "2026-12-05" }. They become a list of [reminderId, date] pairs.
// A malformed entry is reported by its position, so the submitted text is never repeated.
const snoozes = z
  .unknown()
  .default({})
  .transform((value, context) => {
    const reject = (message, path = []) => {
      context.addIssue({ code: 'custom', message, path });
    };
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      reject('Snoozes must be an object');
      return z.NEVER;
    }
    const entries = Object.entries(value);
    if (entries.length > MAX_IMPORT_SNOOZES) {
      reject(`Snoozes cannot have more than ${MAX_IMPORT_SNOOZES} entries`);
      return z.NEVER;
    }
    entries.forEach(([reminderId, until], index) => {
      if (!snoozeParams.shape.reminderId.safeParse(reminderId).success) {
        reject('Reminder id is not valid', [index]);
      } else if (!parseDateOnly(until)) {
        reject('Snooze date must be a valid date (YYYY-MM-DD)', [index]);
      }
    });
    return entries;
  });

const RECORD_LISTS = ['bills', 'documents', 'subscriptions', 'tasks', 'appointments'];

// The names match the frontend's "lifesync_..." values, already read from JSON.
export const importBody = z
  .strictObject({
    version: z.literal(IMPORT_VERSION, { error: `Version must be ${IMPORT_VERSION}` }),
    bills: records('Bills', bill),
    documents: records('Documents', document),
    subscriptions: records('Subscriptions', subscription),
    tasks: records('Tasks', task),
    appointments: records('Appointments', appointment),
    activity: list('Activity', activityEntry, MAX_ACTIVITY).default([]),
    snoozes,
  })
  .superRefine((data, context) => {
    // An empty import would use up the one allowed import for nothing.
    if (RECORD_LISTS.every((name) => data[name]?.length === 0)) {
      context.addIssue({
        code: 'custom',
        path: ['records'],
        message: 'The import needs at least one record',
      });
    }
  });

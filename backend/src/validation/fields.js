// Reusable field rules, with the same limits and wording as the frontend forms.
// None of them sets a default: a default would overwrite stored values during a partial update.
// Each module adds its own defaults to its "create" rules.
import { z } from 'zod';
import { parseDateOnly } from '../utils/dates.js';

export const MAX_AMOUNT = 10_000_000; // ₹1 crore
export const MIN_DATE = '1900-01-01';
export const MAX_DATE = '2100-12-31';

// "is required" when the field is missing, otherwise "must be ..."
const typeMessage = (label, kind) => ({
  error: (issue) =>
    issue.input === undefined ? `${label} is required` : `${label} must be ${kind}`,
});

// Control characters, such as NUL or the terminal's escape, are refused. Tabs and line breaks are not.
const CONTROL_CHARACTER = /(?![\t\n\r])\p{Cc}/u;

const text = (label, maxLength) =>
  z
    .string(typeMessage(label, 'text'))
    .trim()
    .max(maxLength, `${label} cannot be longer than ${maxLength} characters`)
    .refine(
      (value) => !CONTROL_CHARACTER.test(value),
      `${label} contains characters that are not allowed`,
    );

export const requiredText = (label, maxLength) =>
  text(label, maxLength).min(1, `${label} is required`);

export const optionalText = (label, maxLength) => text(label, maxLength);

// Rounding to two decimals must give back exactly the same number. Multiplying by 100 and using a
// tolerance does not work: for large amounts the rounding noise grows past the tolerance.
const hasAtMostTwoDecimals = (value) => Number(value.toFixed(2)) === value;

export const money = (label) =>
  z
    .number(typeMessage(label, 'a number'))
    .gt(0, `${label} must be greater than 0`)
    .max(MAX_AMOUNT, `${label} cannot be more than ${MAX_AMOUNT.toLocaleString('en-IN')}`)
    .refine(hasAtMostTwoDecimals, `${label} can have at most 2 decimal places`);

function dateRule(label, { allowEmpty }) {
  return z.string(typeMessage(label, 'a date')).superRefine((value, context) => {
    if (value === '') {
      if (!allowEmpty) context.addIssue({ code: 'custom', message: `${label} is required` });
    } else if (!parseDateOnly(value)) {
      context.addIssue({ code: 'custom', message: `${label} must be a valid date (YYYY-MM-DD)` });
    } else if (value < MIN_DATE || value > MAX_DATE) {
      context.addIssue({ code: 'custom', message: `${label} must be between 1900 and 2100` });
    }
  });
}

export const requiredDate = (label) => dateRule(label, { allowEmpty: false });

// "" means "no date", for example a document that never expires.
export const optionalDate = (label) => dateRule(label, { allowEmpty: true });

export const timeOfDay = (label) =>
  z
    .string(typeMessage(label, 'a time'))
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, `${label} must be a time such as 09:30`);

export const oneOf = (label, options) =>
  z.enum(options, {
    error: (issue) =>
      issue.input === undefined
        ? `${label} is required`
        : `${label} must be one of: ${options.join(', ')}`,
  });

export const flag = (label) => z.boolean(typeMessage(label, 'true or false'));

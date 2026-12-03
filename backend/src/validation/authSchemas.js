// Input rules for the account routes.
import { z } from 'zod';
import { isValidTimeZone } from '../utils/dates.js';
import { MAX_PASSWORD_BYTES, MIN_PASSWORD_CHARACTERS } from '../utils/passwords.js';
import { requiredText } from './fields.js';

const name = requiredText('Name', 60);

const email = requiredText('Email', 254)
  .transform((value) => value.toLowerCase())
  .pipe(z.email('Email must be a valid email address'));

// Offsets such as "+05:30" are understood by the date library but are not names: they would not
// follow daylight saving changes.
const isTimeZoneName = (value) => !/^[+\-\u2212]/.test(value) && isValidTimeZone(value);

const timeZone = z
  .string('Time zone must be text')
  .max(100, 'Time zone is too long')
  .refine(isTimeZoneName, 'Time zone must be a name such as Asia/Kolkata');

const passwordText = (label) =>
  z.string({
    error: (issue) =>
      issue.input === undefined ? `${label} is required` : `${label} must be text`,
  });

// Passwords are never trimmed or changed.
const newPassword = (label) =>
  passwordText(label)
    .refine(
      (value) => [...value].length >= MIN_PASSWORD_CHARACTERS,
      `${label} must be at least ${MIN_PASSWORD_CHARACTERS} characters`,
    )
    .refine(
      (value) => Buffer.byteLength(value, 'utf8') <= MAX_PASSWORD_BYTES,
      `${label} is too long (${MAX_PASSWORD_BYTES} bytes at most)`,
    );

// A password being checked, not chosen: only required, with a generous upper limit.
const existingPassword = (label) =>
  passwordText(label).min(1, `${label} is required`).max(1000, `${label} is too long`);

export const registerBody = z.strictObject({ name, email, password: newPassword('Password') });

export const loginBody = z.strictObject({ email, password: existingPassword('Password') });

export const profileBody = z
  .strictObject({ name: name.optional(), timeZone: timeZone.optional() })
  .refine((body) => Object.keys(body).length > 0, 'Send a name or a time zone');

export const passwordBody = z.strictObject({
  currentPassword: existingPassword('Current password'),
  newPassword: newPassword('New password'),
});

export const deleteAccountBody = z.strictObject({ password: existingPassword('Password') });

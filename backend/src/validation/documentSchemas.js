// Input rules for documents, matching the frontend's document form.
import { z } from 'zod';
import { parseDateOnly } from '../utils/dates.js';
import { optionalDate, optionalText, oneOf, requiredText } from './fields.js';
import { paginationFields } from './paginationFields.js';

export const DOCUMENT_TYPES = [
  'Aadhaar',
  'PAN',
  'Passport',
  'Driving Licence',
  'Insurance',
  'Other',
];
export const EXPIRY_BEFORE_ISSUE = 'Expiry date cannot be earlier than the issue date';

const type = oneOf('Document type', DOCUMENT_TYPES);
const holder = requiredText('Holder name', 60);
// Numbers such as Aadhaar and PAN are not format-checked, as in the frontend.
const number = requiredText('Document number', 40);
const issueDate = optionalDate('Issue date'); // "" means no date
const expiryDate = optionalDate('Expiry date');
const notes = optionalText('Notes', 500);

// Only compared when both dates are filled in and real. The same day is allowed.
export const datesOutOfOrder = ({ issueDate: issued, expiryDate: expires }) =>
  Boolean(parseDateOnly(issued) && parseDateOnly(expires) && expires < issued);

// The owner and the record's own ID and timestamps are set by the server, so strictObject rejects them.
export const createDocumentBody = z
  .strictObject({
    type,
    holder,
    number,
    issueDate: issueDate.default(''),
    expiryDate: expiryDate.default(''),
    notes: notes.default(''),
  })
  .superRefine((document, context) => {
    if (datesOutOfOrder(document)) {
      context.addIssue({ code: 'custom', path: ['expiryDate'], message: EXPIRY_BEFORE_ISSUE });
    }
  });

// An update may send only some fields, so the date order is checked against the stored
// document in the service, not here.
export const updateDocumentBody = z
  .strictObject({
    type: type.optional(),
    holder: holder.optional(),
    number: number.optional(),
    issueDate: issueDate.optional(),
    expiryDate: expiryDate.optional(),
    notes: notes.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export const documentParams = z.strictObject({
  id: z.string().min(1).max(100, 'Document id is too long'),
});

export const documentListQuery = z.strictObject({ type: type.optional(), ...paginationFields });

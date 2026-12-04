// Optional paging for record lists. Spread these into a list's query rules.
import { z } from 'zod';

export const MAX_PAGE_LIMIT = 100;
export const MAX_PAGE_OFFSET = 999_999;

// Query values arrive as text, so only plain digits are accepted ("1e1", " 5" or "05" are not).
function wholeNumber(label, min, max) {
  const message = `${label} must be a whole number from ${min} to ${max}`;
  return z
    .string(message)
    .regex(/^(0|[1-9]\d{0,5})$/, message)
    .transform(Number)
    .refine((value) => value >= min && value <= max, message);
}

export const paginationFields = {
  limit: wholeNumber('Limit', 1, MAX_PAGE_LIMIT).optional(),
  offset: wholeNumber('Offset', 0, MAX_PAGE_OFFSET).optional(),
};

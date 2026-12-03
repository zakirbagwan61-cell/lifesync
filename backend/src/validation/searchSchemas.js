// Input rules for search.
import { z } from 'zod';
import { SEARCH_KINDS, SEARCH_SORTS } from '../utils/search.js';
import { oneOf, requiredText } from './fields.js';

export const SEARCH_MAX_LENGTH = 100;
export const SEARCH_MAX_LIMIT = 50;

const limitMessage = `Limit must be a whole number from 1 to ${SEARCH_MAX_LIMIT}`;

// Query values arrive as text, so only plain digits are accepted ("1e1" or " 5" are not).
const limit = z
  .string(limitMessage)
  .regex(/^[1-9]\d?$/, limitMessage)
  .transform(Number)
  .refine((value) => value <= SEARCH_MAX_LIMIT, limitMessage);

export const searchQuery = z.strictObject({
  q: requiredText('Search text', SEARCH_MAX_LENGTH),
  type: oneOf('Type', SEARCH_KINDS).optional(),
  sort: oneOf('Sort', SEARCH_SORTS).default('relevance'),
  limit: limit.optional(),
});

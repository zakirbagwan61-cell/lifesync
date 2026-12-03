// Checks a request against zod rules before the controller runs. Use z.strictObject() for the rules,
// so unknown fields are rejected. A route that declares no query or body rules accepts none, so
// validate() with no rules belongs on routes that take no input. Controllers read only the checked
// values, from req.validated.
import { z } from 'zod';
import { HttpError } from '../utils/httpError.js';

const PARTS = ['params', 'query', 'body'];
// A large invalid request, such as an import, must not produce an equally large answer.
export const MAX_FIELD_MESSAGES = 50;
// Longer than any real field name. An unknown name comes from the client, so it is cut short.
export const MAX_FIELD_NAME = 60;

const NO_FIELDS = z.strictObject({});

const shorten = (name) =>
  String(name).length > MAX_FIELD_NAME ? `${String(name).slice(0, MAX_FIELD_NAME)}…` : String(name);
const fieldName = (path) => path.map(shorten).join('.');

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// One message per field. Messages never repeat the submitted value.
function collect(fields, part, issues) {
  for (const issue of issues) {
    if (issue.code === 'unrecognized_keys') {
      issue.keys.forEach((key) => fields.set(fieldName([...issue.path, key]), 'Unknown field'));
    } else {
      const name = fieldName(issue.path) || part;
      if (!fields.has(name)) fields.set(name, issue.message);
    }
  }
}

export function validate(declared = {}) {
  const rules = { query: NO_FIELDS, body: NO_FIELDS, ...declared };

  return function validateRequest(req, _res, next) {
    // A route without body rules may be called without a body, but not with anything else in it.
    const body = declared.body ? req.body : (req.body ?? {});
    if (!isObject(body)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Request body must be a JSON object');
    }
    const input = { params: req.params, query: req.query, body };

    const validated = {};
    const fields = new Map();
    for (const part of PARTS.filter((name) => rules[name])) {
      const result = rules[part].safeParse(input[part]);
      if (result.success) validated[part] = result.data;
      else collect(fields, part, result.error.issues);
    }

    if (fields.size > 0) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        'Please check the highlighted fields',
        Object.fromEntries([...fields].slice(0, MAX_FIELD_MESSAGES)),
      );
    }
    req.validated = validated;
    next();
  };
}

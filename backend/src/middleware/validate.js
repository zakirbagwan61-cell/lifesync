// Checks a request against zod rules before the controller runs. Use z.strictObject() for the rules,
// so unknown fields are rejected. Controllers read only the checked values, from req.validated.
import { HttpError } from '../utils/httpError.js';

const PARTS = ['params', 'query', 'body'];
// A large invalid request, such as an import, must not produce an equally large answer.
export const MAX_FIELD_MESSAGES = 50;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// One message per field. Messages never repeat the submitted value.
function collect(fields, part, issues) {
  for (const issue of issues) {
    if (issue.code === 'unrecognized_keys') {
      issue.keys.forEach((key) => fields.set([...issue.path, key].join('.'), 'Unknown field'));
    } else {
      const name = issue.path.join('.') || part;
      if (!fields.has(name)) fields.set(name, issue.message);
    }
  }
}

export function validate(rules) {
  return function validateRequest(req, _res, next) {
    if (rules.body && !isObject(req.body)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Request body must be a JSON object');
    }

    const validated = {};
    const fields = new Map();
    for (const part of PARTS.filter((name) => rules[name])) {
      const result = rules[part].safeParse(req[part]);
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

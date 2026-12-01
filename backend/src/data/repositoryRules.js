// Safety rules that every repository must apply, whether it stores data in memory or in MongoDB.
//
// A repository holds one collection and offers these asynchronous methods. Each one needs the owner's
// ID, so a record can never be reached without saying whose it is.
//   create(ownerId, data)                      -> record
//   findById(ownerId, id)                      -> record or null
//   list(ownerId, where)                       -> records in creation order
//   count(ownerId, where)                      -> number
//   update(ownerId, id, changes, { expect })   -> record, or null if missing or `expect` no longer matches
//   delete(ownerId, id)                        -> deleted record or null
//   deleteMany(ownerId, where)                 -> number deleted
//
// The users repository is different, because accounts have no owner. Email addresses are unique
// (callers pass them already lowercased), and a taken one raises DuplicateError.
//   create(data)                    -> user
//   findById(id)                    -> user or null
//   findByEmail(email)              -> user or null
//   update(id, changes, { expect }) -> user, or null if missing or `expect` no longer matches
//   delete(id)                      -> deleted user or null

// Set by the repository itself. Values supplied by a caller are ignored.
const PROTECTED_FIELDS = ['id', 'userId', 'createdAt', 'updatedAt'];

const isPlainObject = (value) =>
  value !== null &&
  typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

// Names like "$where" or "a.b" have a special meaning to MongoDB, so they are never allowed.
function checkFieldName(name) {
  if (name.startsWith('$') || name.includes('.') || name === '__proto__') {
    throw new TypeError(`Field name is not allowed: ${name}`);
  }
}

export function requireOwner(ownerId) {
  if (typeof ownerId !== 'string' || ownerId === '') {
    throw new TypeError('An owner ID is required.');
  }
}

export function cleanData(data) {
  if (!isPlainObject(data)) throw new TypeError('Record data must be a plain object.');
  Object.keys(data).forEach(checkFieldName);
  return Object.fromEntries(
    Object.entries(data).filter(([name]) => !PROTECTED_FIELDS.includes(name)),
  );
}

// A filter only compares fields with simple values: no operators, objects or lists.
export function checkFilter(where) {
  if (!isPlainObject(where)) throw new TypeError('A filter must be a plain object.');
  for (const [name, value] of Object.entries(where)) {
    checkFieldName(name);
    if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) {
      throw new TypeError(`Filter value must be text, a number, true, false or null: ${name}`);
    }
  }
  return where;
}

// One collection kept in a Map. TEMPORARY: everything here is lost when the process stops.
import { checkFilter, cleanData, requireOwner } from '../repositoryRules.js';

export const matches = (record, where) =>
  Object.entries(where).every(([name, value]) => record[name] === value);

// `getTable` returns the current Map. `run` decides when an operation may execute.
// Records are copied on the way in and out, and replaced rather than changed in place.
export function createMemoryRepository({ getTable, run, clock, generateId }) {
  const owned = (ownerId, id) => {
    requireOwner(ownerId);
    const record = getTable().get(id);
    return record?.userId === ownerId ? record : null;
  };

  const select = (ownerId, where) => {
    requireOwner(ownerId);
    checkFilter(where);
    return [...getTable().values()].filter(
      (record) => record.userId === ownerId && matches(record, where),
    );
  };

  return {
    create: (ownerId, data) =>
      run(() => {
        requireOwner(ownerId);
        const now = clock().toISOString();
        const record = structuredClone({
          ...cleanData(data),
          id: generateId(),
          userId: ownerId,
          createdAt: now,
          updatedAt: now,
        });
        getTable().set(record.id, record);
        return structuredClone(record);
      }),

    findById: (ownerId, id) => run(() => structuredClone(owned(ownerId, id))),

    list: (ownerId, where = {}) => run(() => structuredClone(select(ownerId, where))),

    count: (ownerId, where = {}) => run(() => select(ownerId, where).length),

    update: (ownerId, id, changes, { expect = {} } = {}) =>
      run(() => {
        checkFilter(expect);
        const current = owned(ownerId, id);
        // The check and the write happen in one step, so two callers cannot both succeed.
        if (!current || !matches(current, expect)) return null;
        const record = structuredClone({
          ...current,
          ...cleanData(changes),
          updatedAt: clock().toISOString(),
        });
        getTable().set(id, record);
        return structuredClone(record);
      }),

    delete: (ownerId, id) =>
      run(() => {
        const current = owned(ownerId, id);
        if (!current) return null;
        getTable().delete(id);
        return structuredClone(current);
      }),

    deleteMany: (ownerId, where = {}) =>
      run(() => {
        const selected = select(ownerId, where);
        selected.forEach((record) => getTable().delete(record.id));
        return selected.length;
      }),
  };
}

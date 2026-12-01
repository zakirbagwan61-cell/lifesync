// User accounts kept in a Map. TEMPORARY: every account is lost when the process stops.
import { DuplicateError } from '../errors.js';
import { checkFilter, cleanData } from '../repositoryRules.js';
import { matches } from './memoryRepository.js';

export function createMemoryUserRepository({ getTable, run, clock, generateId }) {
  const withEmail = (email) => [...getTable().values()].find((user) => user.email === email);

  // Checked in the same step as the write, so two requests cannot both take one email.
  function claimEmail(email, ownId) {
    if (typeof email !== 'string' || email === '') throw new TypeError('A user needs an email.');
    const holder = withEmail(email);
    if (holder && holder.id !== ownId) throw new DuplicateError('email');
  }

  return {
    create: (data) =>
      run(() => {
        const clean = cleanData(data);
        claimEmail(clean.email);
        const now = clock().toISOString();
        const user = structuredClone({
          ...clean,
          id: generateId(),
          createdAt: now,
          updatedAt: now,
        });
        getTable().set(user.id, user);
        return structuredClone(user);
      }),

    findById: (id) => run(() => structuredClone(getTable().get(id) ?? null)),

    findByEmail: (email) => run(() => structuredClone(withEmail(email) ?? null)),

    update: (id, changes, { expect = {} } = {}) =>
      run(() => {
        checkFilter(expect);
        const current = getTable().get(id);
        if (!current || !matches(current, expect)) return null;
        const clean = cleanData(changes);
        if (Object.hasOwn(clean, 'email')) claimEmail(clean.email, id);
        const user = structuredClone({ ...current, ...clean, updatedAt: clock().toISOString() });
        getTable().set(id, user);
        return structuredClone(user);
      }),

    delete: (id) =>
      run(() => {
        const current = getTable().get(id);
        if (!current) return null;
        getTable().delete(id);
        return structuredClone(current);
      }),
  };
}

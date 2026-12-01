// The temporary data store. TEMPORARY: it is not persistence; a restart erases all data.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { COLLECTIONS } from '../collections.js';
import { createMemoryRepository } from './memoryRepository.js';
import { createMemoryUserRepository } from './memoryUserRepository.js';

export function createMemoryStore({ clock = () => new Date(), generateId = randomUUID } = {}) {
  let tables = new Map([...COLLECTIONS, 'users'].map((name) => [name, new Map()]));

  // Operations wait in one line, so nothing can slip into the middle of a transaction.
  let queue = Promise.resolve();
  const enqueue = (work) => {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  };

  // Remembers whether the current code is running inside a transaction.
  const activeTransaction = new AsyncLocalStorage();

  // Waiting in line from inside a transaction would wait forever, so fail loudly instead.
  function assertNotInTransaction() {
    if (activeTransaction.getStore()?.open) {
      throw new Error('Inside a transaction, use only the repositories passed to it.');
    }
  }

  const buildRepositories = (run) => {
    const options = (name) => ({ getTable: () => tables.get(name), run, clock, generateId });
    return {
      ...Object.fromEntries(
        COLLECTIONS.map((name) => [name, createMemoryRepository(options(name))]),
      ),
      users: createMemoryUserRepository(options('users')),
    };
  };

  const repos = buildRepositories(async (operation) => {
    assertNotInTransaction();
    return enqueue(operation);
  });

  // Runs `work(repos)`. If it throws, every change it made is undone.
  async function transaction(work) {
    assertNotInTransaction();
    return enqueue(async () => {
      const context = { open: true };
      const snapshot = new Map([...tables].map(([name, table]) => [name, new Map(table)]));
      const transactionRepos = buildRepositories(async (operation) => {
        if (!context.open) throw new Error('This transaction has already finished.');
        return operation();
      });
      try {
        return await activeTransaction.run(context, () => work(transactionRepos));
      } catch (error) {
        tables = snapshot;
        throw error;
      } finally {
        context.open = false;
      }
    });
  }

  return {
    kind: 'memory',
    persistent: false,
    repos,
    transaction,
    isReady: async () => true,
    close: async () => {},
  };
}

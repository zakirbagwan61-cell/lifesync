import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { describeStoreContract } from '../test-support/repositoryContract.js';
import { describeUserStoreContract } from '../test-support/userRepositoryContract.js';
import { ConfigError } from '../src/config/env.js';
import { createStore } from '../src/data/createStore.js';
import { createMemoryStore } from '../src/data/memory/memoryStore.js';

describeStoreContract('memory store', createMemoryStore);
describeUserStoreContract('memory store', createMemoryStore);

describe('temporary storage', () => {
  test('says that it is not persistent', async () => {
    const store = createStore({ dataStore: 'memory' });

    assert.equal(store.kind, 'memory');
    assert.equal(store.persistent, false);
    assert.equal(await store.isReady(), true);
  });

  test('starts empty every time', async () => {
    await createMemoryStore().repos.bills.create('owner', {});
    assert.equal(await createMemoryStore().repos.bills.count('owner'), 0);
  });

  test('refuses the MongoDB store until it exists', () => {
    assert.throws(
      () => createStore({ dataStore: 'mongo' }),
      (error) => error instanceof ConfigError && /Phase 13/.test(error.message),
    );
  });
});

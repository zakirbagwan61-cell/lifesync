// The most records of each kind one user may keep.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sampleAppointment } from '../test-support/appointmentTestApp.js';
import { sampleBill, startBillApp } from '../test-support/billTestApp.js';
import { sampleDocument } from '../test-support/documentTestApp.js';
import { sampleSubscription } from '../test-support/subscriptionTestApp.js';
import { sampleTask } from '../test-support/taskTestApp.js';
import { DEFAULT_RECORD_LIMITS } from '../src/utils/recordLimits.js';
import { buildSampleData } from '../src/utils/sampleData.js';
import { MAX_IMPORT_RECORDS } from '../src/validation/dataSchemas.js';

const KINDS = [
  { collection: 'bills', item: 'bill', sample: sampleBill },
  { collection: 'documents', item: 'document', sample: sampleDocument },
  { collection: 'subscriptions', item: 'subscription', sample: sampleSubscription },
  { collection: 'tasks', item: 'task', sample: sampleTask },
  { collection: 'appointments', item: 'appointment', sample: sampleAppointment },
];

const few = Object.fromEntries(KINDS.map(({ collection }) => [collection, 3]));

const assertFull = (res) => {
  assert.equal(res.status, 409, res.text);
  assert.equal(res.error.code, 'RECORD_LIMIT_REACHED');
};

// Fills storage directly, which is much faster than a thousand requests.
async function fill(store, ownerId, collection, count, data) {
  await store.transaction(async (repos) => {
    for (let i = 0; i < count; i += 1) await repos[collection].create(ownerId, data);
  });
}

describe('record limits', () => {
  test('have the agreed defaults', () => {
    assert.deepEqual(DEFAULT_RECORD_LIMITS, {
      bills: 2000,
      documents: 1000,
      subscriptions: 1000,
      tasks: 1000,
      appointments: 1000,
    });
  });

  test('leave room for the largest import and the sample data', () => {
    const sample = buildSampleData('2026-12-01');
    for (const [collection, limit] of Object.entries(DEFAULT_RECORD_LIMITS)) {
      assert.ok(MAX_IMPORT_RECORDS <= limit, collection);
      assert.ok(sample[collection].length <= limit, collection);
    }
  });

  for (const { collection, item, sample } of KINDS) {
    describe(collection, () => {
      test('stop at the real limit', async (t) => {
        const { store, signUp } = await startBillApp(t);
        const asha = await signUp();
        const limit = DEFAULT_RECORD_LIMITS[collection];
        await fill(store, asha.user.id, collection, limit - 1, sample());

        assert.equal((await asha.as('POST', `/${collection}`, sample())).status, 201);
        assertFull(await asha.as('POST', `/${collection}`, sample()));
        assert.equal(await store.repos[collection].count(asha.user.id), limit);
      });

      test('leave nothing behind when refused, and free a place on delete', async (t) => {
        const { store, signUp } = await startBillApp(t, { recordLimits: few });
        const asha = await signUp();
        const add = () => asha.as('POST', `/${collection}`, sample());
        const first = (await add()).data[item];
        await add();
        await add();
        const history = await asha.history();

        assertFull(await add());
        assert.deepEqual(await asha.history(), history);
        assert.equal(await store.repos[collection].count(asha.user.id), 3);

        assert.equal((await asha.as('GET', `/${collection}/${first.id}`)).status, 200);
        assert.equal((await asha.as('DELETE', `/${collection}/${first.id}`)).status, 200);
        assert.equal((await add()).status, 201);
        assertFull(await add());
      });

      test('hold when requests arrive together', async (t) => {
        const { store, signUp } = await startBillApp(t, { recordLimits: few });
        const asha = await signUp();

        const results = await Promise.all(
          Array.from({ length: 8 }, () => asha.as('POST', `/${collection}`, sample())),
        );

        assert.equal(results.filter((r) => r.status === 201).length, 3);
        assert.equal(results.filter((r) => r.status === 409).length, 5);
        assert.equal(await store.repos[collection].count(asha.user.id), 3);
      });

      test('are counted for each user and kind separately', async (t) => {
        const { signUp } = await startBillApp(t, { recordLimits: { [collection]: 1 } });
        const asha = await signUp('Asha');
        const ben = await signUp('Ben');
        const other = KINDS.find((kind) => kind.collection !== collection);

        assert.equal((await asha.as('POST', `/${collection}`, sample())).status, 201);
        assertFull(await asha.as('POST', `/${collection}`, sample()));

        assert.equal((await ben.as('POST', `/${collection}`, sample())).status, 201);
        assert.equal((await asha.as('POST', `/${other.collection}`, other.sample())).status, 201);
      });

      test('still reject invalid input first', async (t) => {
        const { signUp } = await startBillApp(t, { recordLimits: { [collection]: 0 } });
        const asha = await signUp();

        assert.equal((await asha.as('POST', `/${collection}`, {})).status, 400);
        assertFull(await asha.as('POST', `/${collection}`, sample()));
      });
    });
  }
});

describe('paying a recurring bill at the bill limit', () => {
  async function setup(t, limit) {
    const app = await startBillApp(t, { recordLimits: { bills: limit } });
    return { ...app, asha: await app.signUp() };
  }

  test('is refused and changes nothing', async (t) => {
    const { asha, store } = await setup(t, 1);
    const bill = await asha.add({ recurring: true });
    const stored = await store.repos.bills.list(asha.user.id);
    const history = await asha.history();

    const res = await asha.pay(bill);

    assertFull(res);
    assert.match(res.error.message, /next month's bill/);
    assert.deepEqual(await store.repos.bills.list(asha.user.id), stored);
    assert.deepEqual(await asha.history(), history);
  });

  test('works after monthly repeat is turned off', async (t) => {
    const { asha } = await setup(t, 1);
    const bill = await asha.add({ recurring: true });
    await asha.as('PATCH', `/bills/${bill.id}`, { recurring: false });

    const res = await asha.pay(bill);

    assert.equal(res.status, 200, res.text);
    assert.equal(res.data.nextBill, null);
  });

  test('works when there is room for exactly one more', async (t) => {
    const { asha } = await setup(t, 2);
    const bill = await asha.add({ recurring: true });

    const res = await asha.pay(bill);

    assert.equal(res.status, 200, res.text);
    assert.ok(res.data.nextBill);
    assert.equal((await asha.bills()).length, 2);
  });

  test('works when next month’s bill is already there, and reopening still works', async (t) => {
    const { asha, store } = await setup(t, 2);
    const bill = await asha.add({ recurring: true });
    const { nextBill } = (await asha.pay(bill)).data;
    // Changing the next bill makes reopening keep it, so paying again creates nothing.
    await asha.as('PATCH', `/bills/${nextBill.id}`, { amount: 1 });
    assert.equal((await asha.reopen(bill)).status, 200);

    const res = await asha.pay(bill);

    assert.equal(res.status, 200, res.text);
    assert.equal(res.data.nextBill, null);
    assert.equal(await store.repos.bills.count(asha.user.id), 2);
  });

  test('works when no later date is possible', async (t) => {
    const { asha } = await setup(t, 1);
    const bill = await asha.add({ recurring: true, dueDate: '2100-12-15' });

    assert.equal((await asha.pay(bill)).status, 200);
  });
});

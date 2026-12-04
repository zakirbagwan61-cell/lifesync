// Optional paging on the record lists and the bill history.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sampleAppointment } from '../test-support/appointmentTestApp.js';
import { sampleBill, startBillApp } from '../test-support/billTestApp.js';
import { sampleDocument } from '../test-support/documentTestApp.js';
import { sampleSubscription } from '../test-support/subscriptionTestApp.js';
import { sampleTask } from '../test-support/taskTestApp.js';

// Five records each, created out of order. Those with `match` are the ones the filter finds.
const DAYS = ['2026-12-14', '2026-12-11', '2026-12-15', '2026-12-12', '2026-12-13'];
const isMatch = (i) => i % 2 === 0;

const LISTS = [
  {
    path: '/bills',
    name: 'bills',
    filter: 'category=Rent',
    record: (i) => sampleBill({ dueDate: DAYS[i], category: isMatch(i) ? 'Rent' : 'Other' }),
  },
  {
    path: '/bills/history',
    createPath: '/bills',
    name: 'bills',
    filter: 'category=Rent',
    record: (i) => sampleBill({ dueDate: DAYS[i], category: isMatch(i) ? 'Rent' : 'Other' }),
    after: (user, bill) => user.pay(bill),
  },
  {
    path: '/documents',
    name: 'documents',
    filter: 'type=PAN',
    record: (i) => sampleDocument({ expiryDate: DAYS[i], type: isMatch(i) ? 'PAN' : 'Other' }),
  },
  {
    path: '/subscriptions',
    name: 'subscriptions',
    filter: 'cycle=Monthly',
    record: (i) =>
      sampleSubscription({ nextRenewal: DAYS[i], cycle: isMatch(i) ? 'Monthly' : 'Yearly' }),
  },
  {
    path: '/tasks',
    name: 'tasks',
    filter: 'priority=High',
    record: (i) => sampleTask({ deadline: DAYS[i], priority: isMatch(i) ? 'High' : 'Low' }),
  },
  {
    path: '/appointments',
    name: 'appointments',
    // Every date is still ahead, so "pending" finds all five.
    filter: 'status=pending',
    matches: 5,
    record: (i) => sampleAppointment({ date: DAYS[i] }),
  },
];

async function setup(t, list) {
  const app = await startBillApp(t);
  const asha = await app.signUp('Asha');
  for (let i = 0; i < DAYS.length; i += 1) {
    const res = await asha.as('POST', list.createPath ?? list.path, list.record(i));
    assert.equal(res.status, 201, res.text);
    if (list.after) assert.equal((await list.after(asha, res.data.bill)).status, 200);
  }
  const get = async (query = '', user = asha) => {
    const res = await user.as('GET', `${list.path}${query ? `?${query}` : ''}`);
    assert.equal(res.status, 200, res.text);
    return res.data;
  };
  return { ...app, asha, get };
}

for (const list of LISTS) {
  describe(`paging GET ${list.path}`, () => {
    test('changes nothing unless asked for', async (t) => {
      const { get } = await setup(t, list);

      const data = await get();

      assert.deepEqual(Object.keys(data), [list.name]);
      assert.equal(data[list.name].length, 5);
    });

    test('gives pages that join up to the full list', async (t) => {
      const { get } = await setup(t, list);
      const all = (await get())[list.name];
      const joined = [];

      for (const offset of [0, 2, 4]) {
        const data = await get(`limit=2&offset=${offset}`);
        assert.deepEqual(data.pagination, { limit: 2, offset, total: 5 });
        joined.push(...data[list.name]);
      }

      assert.deepEqual(joined, all);
    });

    test('accepts either value alone', async (t) => {
      const { get } = await setup(t, list);
      const all = (await get())[list.name];

      const first = await get('limit=3');
      const rest = await get('offset=3');
      const everything = await get('offset=0');

      assert.deepEqual(first.pagination, { limit: 3, offset: 0, total: 5 });
      assert.deepEqual(first[list.name], all.slice(0, 3));
      assert.deepEqual(rest.pagination, { limit: null, offset: 3, total: 5 });
      assert.deepEqual(rest[list.name], all.slice(3));
      assert.deepEqual(everything[list.name], all);
    });

    test('counts and pages the records left after filtering', async (t) => {
      const { get } = await setup(t, list);
      const matching = (await get(list.filter))[list.name];
      const total = list.matches ?? 3;
      assert.equal(matching.length, total);

      const data = await get(`${list.filter}&limit=1&offset=1`);

      assert.deepEqual(data.pagination, { limit: 1, offset: 1, total });
      assert.deepEqual(data[list.name], matching.slice(1, 2));
    });

    test('gives an empty page past the end', async (t) => {
      const { get } = await setup(t, list);

      for (const offset of [5, 999_999]) {
        const data = await get(`limit=100&offset=${offset}`);
        assert.deepEqual(data[list.name], []);
        assert.deepEqual(data.pagination, { limit: 100, offset, total: 5 });
      }
    });

    test('refuses values that are not allowed', async (t) => {
      const { asha } = await setup(t, list);
      const bad = [
        ['limit', ['0', '101', '-1', '1.5', '1e1', '05', '%205', 'ten', '', '1&limit=2']],
        ['offset', ['-1', '1000000', '1.5', '1e1', '00', 'ten', '', '1&offset=2']],
      ];

      for (const [field, values] of bad) {
        for (const value of values) {
          const res = await asha.as('GET', `${list.path}?${field}=${value}`);
          assert.equal(res.status, 400, `${field}=${value}: ${res.text}`);
          assert.ok(res.error.fields[field], `${field}=${value}`);
        }
      }
    });

    test('counts only the signed-in user’s records', async (t) => {
      const { signUp, get } = await setup(t, list);
      const ben = await signUp('Ben');

      const data = await get('limit=10', ben);

      assert.deepEqual(data[list.name], []);
      assert.deepEqual(data.pagination, { limit: 10, offset: 0, total: 0 });
    });
  });
}

describe('paging with the overdue filter', () => {
  test('counts the records the filter keeps', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    for (const dueDate of ['2026-11-01', '2026-12-20', '2026-11-02']) await asha.add({ dueDate });

    const res = await asha.as('GET', '/bills?status=overdue&limit=1');

    assert.deepEqual(res.data.pagination, { limit: 1, offset: 0, total: 2 });
    assert.equal(res.data.bills[0].dueDate, '2026-11-01');
  });
});

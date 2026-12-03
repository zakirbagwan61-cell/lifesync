// GET /api/search: suggestions and results across all of a user's records.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SECRET_NOTES, SECRET_NUMBER } from '../test-support/documentTestApp.js';
import { ids, startReminderApp } from '../test-support/reminderTestApp.js';

const NO_COUNTS = { bill: 0, document: 0, subscription: 0, task: 0, appointment: 0 };

const find = (user, query) => user.as('GET', `/search?${new URLSearchParams(query)}`);

describe('GET /api/search', () => {
  test('answers with nothing when nothing matches', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    const res = await find(asha, { q: 'rent' });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(res.data, { results: [], total: 0, counts: NO_COUNTS });
  });

  test('finds every kind of record and returns structured results', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ title: 'Zed rent', amount: 1200.5 });
    const document = await asha.addDocument({ holder: 'Zed Kumar', expiryDate: '' });
    const subscription = await asha.addSubscription({ name: 'Zed TV' });
    const task = await asha.addTask({ title: 'Call Zed' });
    const appointment = await asha.addAppointment({ location: 'Zed Clinic' });

    const { results, total, counts } = (await find(asha, { q: 'zed', sort: 'date' })).data;

    assert.equal(total, 5);
    assert.deepEqual(counts, { bill: 1, document: 1, subscription: 1, task: 1, appointment: 1 });
    assert.deepEqual(ids(results), [
      `bill-${bill.id}`,
      `subscription-${subscription.id}`,
      `task-${task.id}`,
      `appointment-${appointment.id}`,
      `document-${document.id}`, // no expiry date, so last
    ]);
    assert.deepEqual(results[0], {
      id: `bill-${bill.id}`,
      kind: 'bill',
      sourceId: bill.id,
      title: 'Zed rent',
      date: '2026-12-10',
      completed: false,
      meta: { category: 'Rent', amount: 1200.5 },
    });
    assert.deepEqual(results.at(-1).meta, { maskedNumber: '••••••CRET' });
  });

  test('ranks by relevance unless asked to sort by date', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addAppointment({ title: 'Meeting', location: 'Gym hall', date: '2026-12-02' });
    await asha.addTask({ title: 'Join gym', deadline: '2026-12-03' });
    await asha.addSubscription({ name: 'Gym plan', nextRenewal: '2026-12-20' });
    const titles = async (extra) =>
      (await find(asha, { q: 'gym', ...extra })).data.results.map((r) => r.title);

    assert.deepEqual(await titles(), ['Gym plan', 'Join gym', 'Meeting']);
    assert.deepEqual(await titles({ sort: 'relevance' }), ['Gym plan', 'Join gym', 'Meeting']);
    assert.deepEqual(await titles({ sort: 'date' }), ['Meeting', 'Join gym', 'Gym plan']);
  });

  test('narrows by type and limit, keeping the total and the counts', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    for (let i = 1; i <= 8; i += 1) await asha.addTask({ title: `Gym ${i}` });
    await asha.addBill({ title: 'Gym fee' });

    const suggestions = (await find(asha, { q: 'gym', limit: 6 })).data;
    const tasks = (await find(asha, { q: 'gym', type: 'task' })).data;
    const none = (await find(asha, { q: 'gym', type: 'document' })).data;

    assert.equal(suggestions.results.length, 6);
    assert.equal(suggestions.total, 9);
    assert.equal(tasks.results.length, 8);
    assert.equal(tasks.total, 8);
    assert.deepEqual(tasks.counts, { ...NO_COUNTS, bill: 1, task: 8 });
    assert.deepEqual([none.results, none.total], [[], 0]);
    assert.deepEqual(none.counts, tasks.counts);
  });

  test('accepts one character, trims the text and handles special characters', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addTask({ title: 'Fix (urgent) 50% + #1 & more' });

    for (const q of ['x', '  URGENT  ', '(urgent)', '50%', '+ #1 &']) {
      assert.equal((await find(asha, { q })).data.total, 1, q);
    }
    for (const q of ['.*', '[a-z]+', '\\']) {
      assert.equal((await find(asha, { q })).data.total, 0, q);
    }
  });

  test('includes completed items and shows changes at once', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ title: 'Water' });
    await asha.pay(bill);
    assert.equal((await find(asha, { q: 'water' })).data.results[0].completed, true);

    await asha.as('DELETE', `/bills/${bill.id}`);

    assert.equal((await find(asha, { q: 'water' })).data.total, 0);
  });
});

describe('search input', () => {
  test('rejects missing, empty, over-long, repeated, unknown and invalid input', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const cases = [
      ['', 'q'],
      ['q=', 'q'],
      ['q=%20%20', 'q'],
      [`q=${'a'.repeat(101)}`, 'q'],
      ['q=a&q=b', 'q'],
      ['q=a&type=car', 'type'],
      ['q=a&type=', 'type'],
      ['q=a&sort=newest', 'sort'],
      ['q=a&limit=0', 'limit'],
      ['q=a&limit=51', 'limit'],
      ['q=a&limit=-1', 'limit'],
      ['q=a&limit=1.5', 'limit'],
      ['q=a&limit=1e1', 'limit'],
      ['q=a&limit=', 'limit'],
      ['q=a&limit=2&limit=3', 'limit'],
      ['q=a&userId=1', 'userId'],
    ];

    for (const [query, field] of cases) {
      const res = await asha.as('GET', `/search?${query}`);
      assert.equal(res.status, 400, query);
      assert.equal(res.error.code, 'VALIDATION_ERROR', query);
      assert.deepEqual(Object.keys(res.error.fields), [field], query);
    }
    for (const query of [`q=${'a'.repeat(100)}`, 'q=a&limit=1', 'q=a&limit=50']) {
      assert.equal((await asha.as('GET', `/search?${query}`)).status, 200, query);
    }
  });

  test('does not repeat rejected input', async (t) => {
    const { signUp, logs } = await startReminderApp(t);
    const asha = await signUp();

    const res = await find(asha, { q: SECRET_NUMBER, sort: SECRET_NOTES });

    assert.equal(res.status, 400);
    assert.ok(!res.text.includes(SECRET_NUMBER));
    assert.ok(!res.text.includes(SECRET_NOTES));
    assert.deepEqual(logs, []);
  });
});

describe('search privacy and security', () => {
  test('matches any part of a document number or the notes without ever returning them', async (t) => {
    const { signUp, logs } = await startReminderApp(t);
    const asha = await signUp();
    const document = await asha.addDocument();

    for (const q of [SECRET_NUMBER, 'zxq-44', '4417', SECRET_NOTES, 'notes-88']) {
      const res = await find(asha, { q });
      assert.deepEqual(ids(res.data.results), [`document-${document.id}`], q);
      assert.ok(!res.text.includes(SECRET_NUMBER), q);
      assert.ok(!res.text.includes(SECRET_NOTES), q);
      assert.ok(!res.text.includes(asha.user.id), q);
      assert.ok(!('query' in res.data), q);
    }
    assert.deepEqual(logs, []);
  });

  test('keeps the search text out of the error log', async (t) => {
    const broken = (store) => ({
      ...store,
      repos: {
        ...store.repos,
        documents: {
          ...store.repos.documents,
          list: async () => {
            throw new Error('storage failed');
          },
        },
      },
    });
    const { signUp, logs } = await startReminderApp(t, { wrapStore: broken });
    const asha = await signUp();

    const res = await find(asha, { q: SECRET_NUMBER });

    assert.equal(res.status, 500);
    assert.equal(logs.length, 1);
    assert.ok(logs[0].includes('/api/search'));
    assert.ok(!logs[0].includes(SECRET_NUMBER));
    assert.ok(!res.text.includes(SECRET_NUMBER));
  });

  test('requires a valid login', async (t) => {
    const { call, signUp, time } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addBill({ title: 'Secret landlord' });
    const assertRejected = async (token) => {
      const res = await call('GET', '/search?q=secret', { token });
      assert.equal(res.status, 401);
      assert.equal(res.error.code, 'UNAUTHORIZED');
      assert.ok(!res.text.includes('Secret landlord'));
    };

    await assertRejected(undefined);
    await assertRejected(`${asha.token}x`);
    await asha.as('POST', '/auth/logout');
    await assertRejected(asha.token);
    time.now += 25 * 60 * 60 * 1000;
    await assertRejected(asha.token);
  });

  test('never returns or counts another user’s records', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await ben.addBill({ title: 'Shared word' });
    await ben.addDocument({ notes: 'Shared word' });
    await ben.addSubscription({ name: 'Shared word' });
    await ben.addTask({ title: 'Shared word' });
    await ben.addAppointment({ title: 'Shared word' });
    const mine = await asha.addTask({ title: 'Shared word' });

    const { results, total, counts } = (await find(asha, { q: 'shared word' })).data;

    assert.deepEqual(ids(results), [`task-${mine.id}`]);
    assert.equal(total, 1);
    assert.deepEqual(counts, { ...NO_COUNTS, task: 1 });
  });

  test('only answers GET and writes nothing', async (t) => {
    const { signUp, store } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addDocument();
    const read = () =>
      Promise.all(
        ['documents', 'activity', 'snoozes'].map((name) => store.repos[name].list(asha.user.id)),
      );
    const before = await read();

    await find(asha, { q: 'pan' });
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await asha.as(method, '/search?q=pan', method === 'DELETE' ? undefined : {});
      assert.equal(res.status, 404, method);
    }

    assert.deepEqual(await read(), before);
  });
});

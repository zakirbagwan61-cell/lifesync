// POST /api/data/import: the one-time import of the frontend's saved data.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DEFAULT_RATE_LIMITS } from '../src/middleware/rateLimits.js';
import {
  EVERYTHING,
  RECORDS,
  SECRET_NOTES,
  SECRET_NUMBER,
  localStorageData,
  sampleBill,
  startDataApp,
} from '../test-support/dataTestApp.js';

const IMPORTED = {
  bills: 3,
  documents: 2,
  subscriptions: 1,
  tasks: 2,
  appointments: 1,
  activity: 4,
  snoozes: 2,
};
const NOTHING = Object.fromEntries(EVERYTHING.map((name) => [name, 0]));

const manyBills = (count) =>
  Array.from({ length: count }, (_, i) => ({ ...sampleBill(), id: `n${i}`, status: 'pending' }));

// A wrapped store whose transactions can be interfered with.
const inTransactions = (change) => (store) => ({
  ...store,
  transaction: (work) => store.transaction((repos) => work(change(repos))),
});

describe('POST /api/data/import', () => {
  test('refuses control characters, naming the record, and saves nothing', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    const data = localStorageData();
    data.tasks[1].title = 'File\u0000taxes';
    data.documents[0].notes = '\u001b[31mred';
    data.activity[0].title = 'bell\u0007';

    const res = await asha.import(data);

    assert.equal(res.status, 400, res.text);
    assert.deepEqual(Object.keys(res.error.fields).sort(), [
      'activity.0.title',
      'documents.0.notes',
      'tasks.1.title',
    ]);
    assert.deepEqual(await asha.counts(), NOTHING);
  });

  test('accepts tabs and line breaks', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    const data = localStorageData();
    data.documents[0].notes = 'one\n\ttwo\r\nthree';

    assert.equal((await asha.import(data)).status, 201);
    assert.equal((await asha.stored('documents'))[0].notes, 'one\n\ttwo\r\nthree');
  });

  test('gives a short answer to a very long unknown field name', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();

    const res = await asha.import({ ...localStorageData(), ['k'.repeat(900_000)]: 1 });

    assert.equal(res.status, 400);
    assert.ok(res.text.length < 500);
  });

  test('imports every kind and reports the counts', async (t) => {
    const { signUp, logs } = await startDataApp(t);
    const asha = await signUp();

    const res = await asha.import();

    assert.equal(res.status, 201, res.text);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(res.data, { imported: IMPORTED, skipped: { snoozes: 4 } });
    assert.deepEqual(await asha.counts(), IMPORTED);
    assert.ok(!res.text.includes(SECRET_NUMBER));
    assert.ok(!res.text.includes(SECRET_NOTES));
    assert.deepEqual(logs, []);
  });

  test('keeps the order and values, with new IDs and this owner', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    await asha.import();

    const bills = await asha.stored('bills');
    const tasks = await asha.stored('tasks');
    const documents = await asha.stored('documents');

    assert.deepEqual(bills.map((b) => [b.title, b.dueDate, b.status, b.paidAt]), [
      ['Broadband', '2026-11-10', 'paid', '2026-11-09'],
      ['Broadband', '2026-12-10', 'pending', null],
      ['Rent', '2026-12-20', 'pending', null],
    ]);
    assert.equal(bills[2].amount, 12345.67);
    assert.deepEqual(tasks.map((x) => [x.title, x.completed, x.completedAt]), [
      ['Buy milk', false, null],
      ['File taxes', true, '2026-10-30'],
    ]);
    assert.equal(documents[0].number, SECRET_NUMBER);
    for (const record of [...bills, ...tasks, ...documents]) {
      assert.equal(record.userId, asha.user.id);
      assert.ok(!['b1', 'b2', '3', 't1', 't2', 'd1', 'd2'].includes(record.id));
    }
  });

  test('connects history and snoozes to the new IDs', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    await asha.import();
    const bills = await asha.stored('bills');
    const tasks = await asha.stored('tasks');

    const { activity } = (await asha.as('GET', '/activity')).data;
    const { snoozes } = (await asha.as('GET', '/reminders/snoozes')).data;

    assert.deepEqual(activity.map((e) => e.timestamp.slice(0, 10)), ['2026-11-30', '2026-11-29', '2026-11-28', '2026-11-27']);
    assert.equal(activity[0].itemId, tasks[1].id);
    // A deleted item gets one new ID that matches no record.
    assert.equal(activity[1].itemId, activity[2].itemId);
    assert.notEqual(activity[1].itemId, 'gone');
    assert.ok(!bills.some((b) => b.id === activity[1].itemId));
    assert.ok(!('itemId' in activity[3]));
    assert.deepEqual(snoozes, [
      { reminderId: `bill-${bills[1].id}`, snoozedUntil: '2026-12-08' },
      { reminderId: `bill-${bills[2].id}`, snoozedUntil: '2027-01-01' },
    ]);
  });

  test('does not link recurring bills', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    await asha.import();
    const bills = await asha.stored('bills');
    assert.ok(bills.every((b) => b.generatedFromId === null));

    const res = await asha.as('PATCH', `/bills/${bills[0].id}/reopen`);

    assert.equal(res.data.removedBillId, null);
    assert.equal((await asha.counts()).bills, 3);
  });

  test('does not change the profile name', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();

    const withName = await asha.import({ ...localStorageData(), user: 'Someone Else' });
    await asha.import();

    assert.equal(withName.status, 400);
    assert.deepEqual(Object.keys(withName.error.fields), ['user']);
    assert.equal((await asha.as('GET', '/auth/me')).data.user.name, 'Asha');
  });

  test('accepts a single list, and fills optional record fields', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();

    const res = await asha.import({
      version: 1,
      documents: [{ id: 1, type: 'PAN', holder: 'A', number: 'N1' }],
    });

    assert.equal(res.status, 201, res.text);
    assert.deepEqual(res.data.imported, { ...NOTHING, documents: 1 });
    const [document] = await asha.stored('documents');
    assert.deepEqual([document.issueDate, document.expiryDate, document.notes], ['', '', '']);
  });

  test('replaces history and snoozes left from earlier records', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    const { bill } = (await asha.as('POST', '/bills', sampleBill())).data;
    await asha.as('PUT', `/reminders/snoozes/bill-${bill.id}`, { days: 3 });
    await asha.as('DELETE', `/bills/${bill.id}`);

    await asha.import();

    assert.deepEqual(await asha.counts(), IMPORTED);
    assert.ok((await asha.stored('activity')).every((e) => e.title !== 'Rent' || !e.itemId));
  });

  test('accepts the largest lists, beyond the 100 KB limit of other routes', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    const body = { version: 1, bills: manyBills(1000) };
    assert.ok(JSON.stringify(body).length > 100 * 1024);

    const res = await asha.import(body);

    assert.equal(res.status, 201, res.text);
    assert.equal(res.data.imported.bills, 1000);
  });
});

describe('import is allowed once, into an empty account', () => {
  test('refuses a second import', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    await asha.import();
    const before = await asha.snapshot();

    const res = await asha.import();

    assert.equal(res.status, 409);
    assert.equal(res.error.code, 'DATA_ALREADY_IMPORTED');
    assert.deepEqual(await asha.snapshot(), before);
  });

  test('refuses an account with records, without using up the import', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    await asha.sample();
    const before = await asha.snapshot();

    const res = await asha.import();

    assert.equal(res.status, 409);
    assert.equal(res.error.code, 'DATA_NOT_EMPTY');
    assert.deepEqual(await asha.snapshot(), before);
    await asha.reset();
    assert.equal((await asha.import()).status, 201);
  });

  test('lets only one of two simultaneous imports succeed', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();

    const results = await Promise.all([asha.import(), asha.import()]);

    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    assert.deepEqual(await asha.counts(), IMPORTED);
  });
});

describe('an invalid or failed import changes nothing', () => {
  test('rejects everything for one bad record and names its position', async (t) => {
    const { signUp, logs } = await startDataApp(t);
    const asha = await signUp();
    const before = await asha.snapshot();
    const body = localStorageData();
    body.bills[2].amount = 12.345;
    body.documents[0].userId = 'someone';

    const res = await asha.import(body);

    assert.equal(res.status, 400);
    assert.equal(res.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(Object.keys(res.error.fields).sort(), ['bills.2.amount', 'documents.0.userId']);
    assert.ok(!res.text.includes(SECRET_NUMBER));
    assert.ok(!res.text.includes(SECRET_NOTES));
    assert.deepEqual(await asha.snapshot(), before);
    assert.deepEqual(logs, []);
    assert.equal((await asha.import()).status, 201);
  });

  test('never repeats submitted values, including malformed snooze keys', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    const body = localStorageData();
    body.documents[0].type = SECRET_NUMBER;
    body.snoozes = { [SECRET_NUMBER]: SECRET_NOTES, 'bill-b2': SECRET_NOTES };

    const res = await asha.import(body);

    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.error.fields).sort(), ['documents.0.type', 'snoozes.0', 'snoozes.1']);
    assert.ok(!res.text.includes(SECRET_NUMBER));
    assert.ok(!res.text.includes(SECRET_NOTES));
  });

  test('limits the number of error messages', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();

    const res = await asha.import({ version: 1, bills: manyBills(80).map((b) => ({ ...b, amount: -1 })) });

    assert.equal(res.status, 400);
    assert.equal(Object.keys(res.error.fields).length, 50);
  });

  test('is all or nothing when storage fails midway', async (t) => {
    const failing = (repos) => ({
      ...repos,
      snoozes: { ...repos.snoozes, create: async () => { throw new Error('storage failed'); } },
    });
    const { signUp, logs } = await startDataApp(t, { wrapStore: inTransactions(failing) });
    const asha = await signUp();
    const before = await asha.snapshot();

    const res = await asha.import();

    assert.equal(res.status, 500);
    assert.deepEqual(await asha.snapshot(), before);
    assert.equal(before.user.dataImportedAt, undefined);
    assert.equal(logs.length, 1);
    assert.ok(!logs[0].includes(SECRET_NUMBER));
    assert.ok(!res.text.includes(SECRET_NUMBER));
  });

  test('saves nothing if the session ends while the request runs', async (t) => {
    const ended = (repos) => ({
      ...repos,
      users: { ...repos.users, findById: async (id) => ({ ...(await repos.users.findById(id)), tokenVersion: 99 }) },
    });
    const { signUp } = await startDataApp(t, { wrapStore: inTransactions(ended) });
    const asha = await signUp();

    assert.equal((await asha.import()).status, 401);
    assert.deepEqual(await asha.counts(), NOTHING);
  });

  test('rejects malformed JSON, other content types and non-objects', async (t) => {
    const { call, signUp, logs } = await startDataApp(t);
    const asha = await signUp();
    const send = (options) => call('POST', '/data/import', { token: asha.token, ...options });

    const broken = await send({ raw: `{"version":1,"documents":[{"number":"${SECRET_NUMBER}"` });
    const text = await send({ raw: JSON.stringify(localStorageData()), type: 'text/plain' });
    const array = await send({ raw: '[]' });
    const none = await send({});

    assert.equal(broken.error.code, 'INVALID_JSON');
    assert.ok(!broken.text.includes(SECRET_NUMBER));
    for (const res of [text, array, none]) assert.equal(res.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(await asha.counts(), NOTHING);
    assert.deepEqual(logs, []);
  });
});

describe('import security', () => {
  test('refuses a body over 1 MB, while other routes keep their 100 KB limit', async (t) => {
    const { call, signUp } = await startDataApp(t);
    const asha = await signUp();
    const padded = (bytes) => JSON.stringify({ version: 1, padding: 'x'.repeat(bytes) });
    const send = (path, bytes) => call('POST', path, { token: asha.token, raw: padded(bytes) });

    assert.equal((await send('/data/import', 1024 * 1024)).status, 413);
    assert.equal((await send('/data/import', 900 * 1024)).status, 400);
    for (const path of ['/data/reset', '/data/sample', '/bills']) {
      assert.equal((await send(path, 110 * 1024)).status, 413, path);
    }
    assert.deepEqual(await asha.counts(), NOTHING);
  });

  test('checks the login before reading the body', async (t) => {
    const { call } = await startDataApp(t);

    // Neither broken JSON nor an oversized body is even looked at without a login.
    for (const raw of ['{broken', JSON.stringify({ padding: 'x'.repeat(200 * 1024) })]) {
      const res = await call('POST', '/data/import', { raw });
      assert.equal(res.status, 401);
      assert.equal(res.error.code, 'UNAUTHORIZED');
    }
  });

  test('limits repeated attempts', async (t) => {
    const { signUp } = await startDataApp(t, {
      rateLimits: { dataImport: DEFAULT_RATE_LIMITS.dataImport },
    });
    const asha = await signUp();
    assert.equal(DEFAULT_RATE_LIMITS.dataImport.limit, 10);

    for (let i = 0; i < 10; i += 1) assert.equal((await asha.import({})).status, 400);

    assert.equal((await asha.import()).status, 429);
    assert.deepEqual(await asha.counts(), NOTHING);
  });

  test('cannot reach or affect another user', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await ben.sample();
    const bens = await ben.snapshot();
    const [bensBill] = await ben.stored('bills');
    const body = localStorageData();
    // Another user's real ID is only a label inside the import.
    body.bills[1].id = bensBill.id;
    body.snoozes = { [`bill-${bensBill.id}`]: '2026-12-08' };

    assert.equal((await asha.import(body)).status, 201);

    assert.deepEqual(await ben.snapshot(), bens);
    const [snooze] = await asha.stored('snoozes');
    assert.equal(snooze.reminderId, `bill-${(await asha.stored('bills'))[1].id}`);
  });

  test('treats "__proto__" as ordinary text', async (t) => {
    const { call, signUp } = await startDataApp(t);
    const asha = await signUp();
    const raw = JSON.stringify(localStorageData())
      .replace('"id":"b2"', '"id":"__proto__"')
      .replace('"bill-b2"', '"bill-__proto__"');

    const res = await call('POST', '/data/import', { token: asha.token, raw });
    const polluting = await call('POST', '/data/import', {
      token: asha.token,
      raw: '{"version":1,"snoozes":{"__proto__":"2026-12-05"},"__proto__":{"polluted":true}}',
    });

    assert.equal(res.status, 201, res.text);
    assert.equal(res.data.imported.snoozes, 2);
    assert.equal(polluting.status, 400);
    assert.equal({}.polluted, undefined);
  });

  test('requires a valid login', async (t) => {
    const { call, signUp, time } = await startDataApp(t);
    const asha = await signUp();
    const assertRejected = async (token) => {
      const res = await call('POST', '/data/import', { token, body: localStorageData() });
      assert.equal(res.status, 401);
    };

    await assertRejected(undefined);
    await assertRejected(`${asha.token}x`);
    time.now += 25 * 60 * 60 * 1000;
    await assertRejected(asha.token);
    assert.deepEqual(await asha.counts(RECORDS), Object.fromEntries(RECORDS.map((n) => [n, 0])));
  });
});

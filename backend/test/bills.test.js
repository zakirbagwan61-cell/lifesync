// Creating, reading, changing and protecting bills over HTTP.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sampleBill, startBillApp } from '../test-support/billTestApp.js';

const PUBLIC_FIELDS = [
  'amount',
  'category',
  'createdAt',
  'dueDate',
  'dueState',
  'id',
  'paidAt',
  'recurring',
  'status',
  'title',
  'updatedAt',
];

// Every bill route, using the given bill id.
const routes = (id) => [
  ['GET', '/bills'],
  ['POST', '/bills'],
  ['GET', '/bills/history'],
  ['GET', `/bills/${id}`],
  ['PATCH', `/bills/${id}`],
  ['DELETE', `/bills/${id}`],
  ['PATCH', `/bills/${id}/pay`],
  ['PATCH', `/bills/${id}/reopen`],
];

describe('POST /api/bills', () => {
  test('creates an unpaid bill and returns only public fields', async (t) => {
    const { signUp, store } = await startBillApp(t);
    const asha = await signUp();

    const res = await asha.as('POST', '/bills', sampleBill({ title: '  House rent ' }));

    assert.equal(res.status, 201);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { bill } = res.data;
    assert.deepEqual(Object.keys(bill).sort(), PUBLIC_FIELDS);
    assert.equal(bill.title, 'House rent');
    assert.equal(bill.recurring, false);
    assert.equal(bill.status, 'pending');
    assert.equal(bill.paidAt, null);
    assert.equal(bill.dueState, 'pending');
    assert.equal((await store.repos.bills.findById(asha.user.id, bill.id)).userId, asha.user.id);
  });

  test('accepts large amounts, paise and the limits', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();

    for (const amount of [0.01, 1234.5, 8_388_608.46, 10_000_000]) {
      assert.equal((await asha.add({ amount })).amount, amount);
    }
    for (const dueDate of ['1900-01-01', '2100-12-31', '2028-02-29']) {
      assert.equal((await asha.add({ dueDate })).dueDate, dueDate);
    }
    assert.equal((await asha.add({ title: 'x'.repeat(80) })).title.length, 80);
  });

  test('reports every missing field', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();

    const res = await asha.as('POST', '/bills', {});

    assert.equal(res.status, 400);
    assert.deepEqual(res.error.fields, {
      title: 'Bill name is required',
      category: 'Category is required',
      amount: 'Amount is required',
      dueDate: 'Due date is required',
    });
  });

  test('rejects each invalid value and saves nothing', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    const cases = [
      ['title', '   ', /required/],
      ['title', 'x'.repeat(81), /longer than 80/],
      ['title', 5, /must be text/],
      ['category', 'Water', /must be one of/],
      ['amount', 0, /greater than 0/],
      ['amount', -5, /greater than 0/],
      ['amount', 10_000_000.01, /cannot be more than/],
      ['amount', 1.005, /2 decimal places/],
      ['amount', '500', /must be a number/],
      ['dueDate', '2026-02-30', /valid date/],
      ['dueDate', '10/12/2026', /valid date/],
      ['dueDate', '1899-12-31', /between 1900 and 2100/],
      ['dueDate', '2101-01-01', /between 1900 and 2100/],
      ['dueDate', '', /required/],
      ['recurring', 'yes', /true or false/],
    ];

    for (const [field, value, message] of cases) {
      const res = await asha.as('POST', '/bills', sampleBill({ [field]: value }));
      assert.equal(res.status, 400, `${field}: ${value}`);
      assert.match(res.error.fields[field], message);
    }
    assert.deepEqual(await asha.bills(), []);
  });

  test('refuses fields that only the server may set', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    const forbidden = {
      id: 'chosen',
      userId: 'someone',
      status: 'paid',
      paidAt: '2026-12-01',
      generatedFromId: 'x',
      createdAt: '1999',
      dueState: 'paid',
    };

    const res = await asha.as('POST', '/bills', sampleBill(forbidden));

    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.error.fields).sort(), Object.keys(forbidden).sort());
    assert.deepEqual(await asha.bills(), []);
  });
});

describe('reading bills', () => {
  test('lists the earliest due date first, keeping creation order for ties', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    await asha.add({ title: 'later', dueDate: '2026-12-20' });
    await asha.add({ title: 'tie one', dueDate: '2026-12-05' });
    await asha.add({ title: 'tie two', dueDate: '2026-12-05' });

    assert.deepEqual(
      (await asha.bills()).map((b) => b.title),
      ['tie one', 'tie two', 'later'],
    );
  });

  test('filters by status and category', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    await asha.add({ title: 'late', dueDate: '2026-11-30', category: 'Mobile' });
    await asha.add({ title: 'today', dueDate: '2026-12-01' });
    const done = await asha.add({ title: 'done', dueDate: '2026-11-01' });
    await asha.pay(done);
    const titles = async (query) => (await asha.bills(query)).map((b) => b.title);

    assert.deepEqual(await titles(''), ['done', 'late', 'today']);
    assert.deepEqual(await titles('?status=pending'), ['late', 'today']);
    assert.deepEqual(await titles('?status=overdue'), ['late']);
    assert.deepEqual(await titles('?status=paid'), ['done']);
    assert.deepEqual(await titles('?category=Mobile'), ['late']);
    assert.deepEqual(await titles('?status=pending&category=Rent'), ['today']);
    assert.deepEqual(await titles('?category=Internet'), []);
  });

  test('works out the due state with the frontend’s boundaries', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    const expected = {
      '2026-11-30': 'overdue',
      '2026-12-01': 'soon',
      '2026-12-04': 'soon',
      '2026-12-05': 'pending',
    };

    for (const [dueDate, state] of Object.entries(expected)) {
      assert.equal((await asha.add({ dueDate })).dueState, state, dueDate);
    }
  });

  test('uses the user’s own calendar date', async (t) => {
    const { signUp, time } = await startBillApp(t);
    // 20:00 UTC: already 2 December in India, still 1 December in New York.
    time.now = Date.parse('2026-12-01T20:00:00Z');
    const asha = await signUp();
    const bill = await asha.add({ dueDate: '2026-12-01' });
    assert.equal(bill.dueState, 'overdue');

    await asha.as('PATCH', '/auth/me', { timeZone: 'America/New_York' });

    assert.equal((await asha.as('GET', `/bills/${bill.id}`)).data.bill.dueState, 'soon');
    assert.deepEqual(await asha.bills('?status=overdue'), []);
  });

  test('reads one bill', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    const bill = await asha.add();

    const res = await asha.as('GET', `/bills/${bill.id}`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.data.bill, bill);
  });

  test('rejects unknown and repeated query values', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();

    for (const query of [
      '?status=late',
      '?category=Water',
      '?userId=someone',
      '?category=Rent&category=Mobile',
      '/history?status=pending',
    ]) {
      assert.equal((await asha.as('GET', `/bills${query}`)).status, 400, query);
    }
  });

  test('lists payment history with the newest payment first', async (t) => {
    const { signUp, time } = await startBillApp(t);
    const asha = await signUp();
    const first = await asha.add({ title: 'paid first', category: 'Mobile' });
    const second = await asha.add({ title: 'paid second' });
    await asha.add({ title: 'unpaid' });
    await asha.pay(first);
    // The next day in India, while the login token is still valid.
    time.now = Date.parse('2026-12-02T05:00:00Z');
    await asha.pay(second);

    const all = await asha.as('GET', '/bills/history');
    const mobile = await asha.as('GET', '/bills/history?category=Mobile');

    assert.equal(all.status, 200);
    assert.deepEqual(
      all.data.bills.map((b) => [b.title, b.paidAt]),
      [
        ['paid second', '2026-12-02'],
        ['paid first', '2026-12-01'],
      ],
    );
    assert.deepEqual(
      mobile.data.bills.map((b) => b.title),
      ['paid first'],
    );
  });
});

describe('PATCH and DELETE /api/bills/:id', () => {
  test('changes only the fields sent', async (t) => {
    const { signUp, time } = await startBillApp(t);
    const asha = await signUp();
    const bill = await asha.add({ recurring: true });
    time.now += 1000;

    const res = await asha.as('PATCH', `/bills/${bill.id}`, { amount: 16000.5 });

    assert.equal(res.status, 200);
    assert.deepEqual(
      { ...res.data.bill, updatedAt: bill.updatedAt },
      { ...bill, amount: 16000.5 },
    );
  });

  test('rejects empty, invalid and protected changes', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    const bill = await asha.add();
    const patch = (body) => asha.as('PATCH', `/bills/${bill.id}`, body);

    assert.equal((await patch({})).error.fields.body, 'Send at least one field to change');
    for (const body of [
      { amount: 0 },
      { title: '' },
      { dueDate: '2026-13-01' },
      { status: 'paid' },
      { paidAt: '2026-12-01' },
      { userId: 'someone' },
      { generatedFromId: 'x' },
    ]) {
      assert.equal((await patch(body)).status, 400, JSON.stringify(body));
    }
    assert.deepEqual((await asha.as('GET', `/bills/${bill.id}`)).data.bill, bill);
  });

  test('allows editing a paid bill without changing its payment', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    const bill = await asha.add();
    await asha.pay(bill);

    const res = await asha.as('PATCH', `/bills/${bill.id}`, { amount: 1, recurring: true });

    assert.equal(res.data.bill.status, 'paid');
    assert.equal(res.data.bill.paidAt, '2026-12-01');
    // Switching recurrence on later does not create a bill retroactively.
    assert.equal((await asha.bills()).length, 1);
  });

  test('deletes one bill only', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    const bill = await asha.add({ title: 'go' });
    await asha.add({ title: 'stay' });

    const res = await asha.as('DELETE', `/bills/${bill.id}`);

    assert.equal(res.status, 200);
    assert.equal(res.data.deletedBillId, bill.id);
    assert.equal((await asha.as('GET', `/bills/${bill.id}`)).status, 404);
    assert.equal((await asha.as('DELETE', `/bills/${bill.id}`)).status, 404);
    assert.deepEqual(
      (await asha.bills()).map((b) => b.title),
      ['stay'],
    );
  });

  test('answers 404 for an unknown id and 400 for an oversized one', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();

    for (const [method, path] of routes('missing').slice(3)) {
      const body = method === 'PATCH' && path === '/bills/missing' ? { amount: 5 } : undefined;
      const res = await asha.as(method, path, body);
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.equal(res.error.code, 'BILL_NOT_FOUND');
    }
    assert.equal((await asha.as('GET', `/bills/${'x'.repeat(101)}`)).status, 400);
  });
});

describe('bill security', () => {
  test('requires a valid login on every route', async (t) => {
    const { call, signUp, time } = await startBillApp(t);
    const asha = await signUp();
    const bill = await asha.add();
    const assertAllRejected = async (token) => {
      for (const [method, path] of routes(bill.id)) {
        const res = await call(method, path, { token });
        assert.equal(res.status, 401, `${method} ${path}`);
        assert.equal(res.error.code, 'UNAUTHORIZED');
      }
    };

    await assertAllRejected(undefined);
    await assertAllRejected(`${asha.token}x`);
    await asha.as('POST', '/auth/logout');
    await assertAllRejected(asha.token);
    time.now += 25 * 60 * 60 * 1000;
    await assertAllRejected(asha.token);
  });

  test('hides other users’ bills exactly like missing ones', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    const bill = await asha.add({ recurring: true });

    for (const [method, path] of routes(bill.id).slice(3)) {
      const body = method === 'PATCH' && path === `/bills/${bill.id}` ? { amount: 5 } : undefined;
      const real = await ben.as(method, path, body);
      const fake = await ben.as(method, path.replace(bill.id, 'missing'), body);
      assert.equal(real.status, 404, `${method} ${path}`);
      assert.equal(real.text, fake.text);
    }

    assert.deepEqual(await ben.bills(), []);
    assert.deepEqual((await ben.as('GET', '/bills/history')).data.bills, []);
    assert.deepEqual(await asha.bills(), [bill]);
    assert.deepEqual(await ben.history(), []);
  });

  test('removes a user’s bills with the account, and nobody else’s', async (t) => {
    const { signUp, store } = await startBillApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await asha.add();
    await ben.add();

    await asha.as('DELETE', '/auth/me', { password: asha.password });

    assert.equal(await store.repos.bills.count(asha.user.id), 0);
    assert.equal(await store.repos.bills.count(ben.user.id), 1);
  });

  // Simulates a logout or deletion that lands after authentication but before saving.
  const interruptions = {
    logout: (users, id) => users.update(id, { tokenVersion: 99 }),
    'account deletion': (users, id) => users.delete(id),
  };
  const changes = {
    create: () => ['POST', '/bills', sampleBill()],
    update: (unpaid) => ['PATCH', `/bills/${unpaid.id}`, { amount: 5 }],
    delete: (unpaid) => ['DELETE', `/bills/${unpaid.id}`],
    pay: (unpaid) => ['PATCH', `/bills/${unpaid.id}/pay`],
    reopen: (_unpaid, paid) => ['PATCH', `/bills/${paid.id}/reopen`],
  };
  for (const [event, interrupt] of Object.entries(interruptions)) {
    for (const [change, request] of Object.entries(changes)) {
      test(`saves nothing if a ${event} happens during ${change}`, async (t) => {
        const control = { interrupt: null };
        const { signUp, store } = await startBillApp(t, {
          wrapStore: (inner) => ({
            ...inner,
            transaction: async (work) => {
              await control.interrupt?.();
              return inner.transaction(work);
            },
          }),
        });
        const asha = await signUp();
        const unpaid = await asha.add({ recurring: true });
        const paid = await asha.add({ recurring: true, title: 'paid' });
        await asha.pay(paid);
        const bills = await store.repos.bills.list(asha.user.id);
        const history = await asha.history();
        control.interrupt = () => interrupt(store.repos.users, asha.user.id);

        const res = await asha.as(...request(unpaid, paid));

        assert.equal(res.status, 401);
        assert.deepEqual(await store.repos.bills.list(asha.user.id), bills);
        assert.deepEqual(await asha.history(), history);
      });
    }
  }
});

describe('bill activity', () => {
  test('records each change once, with the current title', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    const bill = await asha.add({ title: 'Old name' });

    await asha.as('PATCH', `/bills/${bill.id}`, { title: 'New name' });
    await asha.pay(bill);
    await asha.reopen(bill);
    await asha.as('DELETE', `/bills/${bill.id}`);

    assert.deepEqual(
      (await asha.history()).map((e) => [e.type, e.action, e.title, e.itemId]),
      [
        ['bill', 'added', 'Old name', bill.id],
        ['bill', 'updated', 'New name', bill.id],
        ['bill', 'paid', 'New name', bill.id],
        ['bill', 'reopened', 'New name', bill.id],
        ['bill', 'deleted', 'New name', bill.id],
      ],
    );
  });

  test('records nothing for reads or rejected requests', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    const bill = await asha.add();

    await asha.bills();
    await asha.as('GET', `/bills/${bill.id}`);
    await asha.as('PATCH', `/bills/${bill.id}`, { amount: -1 });
    await asha.reopen(bill);

    assert.equal((await asha.history()).length, 1);
  });
});

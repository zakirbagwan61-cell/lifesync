// Creating, reading, changing, renewing and protecting subscriptions over HTTP.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sampleSubscription, startSubscriptionApp } from '../test-support/subscriptionTestApp.js';

const PUBLIC_FIELDS = [
  'autoRenew',
  'cost',
  'createdAt',
  'cycle',
  'daysUntilRenewal',
  'id',
  'monthlyCost',
  'name',
  'nextRenewal',
  'renewalState',
  'updatedAt',
  'yearlyCost',
];

const routes = (id) => [
  ['GET', '/subscriptions'],
  ['POST', '/subscriptions'],
  ['GET', '/subscriptions/summary'],
  ['GET', `/subscriptions/${id}`],
  ['PATCH', `/subscriptions/${id}`],
  ['DELETE', `/subscriptions/${id}`],
  ['PATCH', `/subscriptions/${id}/renew`],
];

describe('POST /api/subscriptions', () => {
  test('creates a subscription and returns only public fields', async (t) => {
    const { signUp, store } = await startSubscriptionApp(t);
    const asha = await signUp();

    const res = await asha.as('POST', '/subscriptions', sampleSubscription({ name: '  Netflix ' }));

    assert.equal(res.status, 201);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { subscription } = res.data;
    assert.deepEqual(Object.keys(subscription).sort(), PUBLIC_FIELDS);
    assert.equal(subscription.name, 'Netflix');
    assert.equal(subscription.renewalState, 'upcoming');
    assert.equal(subscription.daysUntilRenewal, 9);
    assert.equal(subscription.monthlyCost, 649);
    assert.equal(subscription.yearlyCost, 7788);
    const stored = await store.repos.subscriptions.findById(asha.user.id, subscription.id);
    assert.equal(stored.userId, asha.user.id);
  });

  test('turns auto-renew off unless it is sent', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const { autoRenew, ...withoutFlag } = sampleSubscription();

    const res = await asha.as('POST', '/subscriptions', withoutFlag);

    assert.equal(res.status, 201);
    assert.equal(res.data.subscription.autoRenew, false);
  });

  test('allows duplicate names and past renewal dates', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    await asha.addSubscription();
    const late = await asha.addSubscription({ nextRenewal: '2026-11-20' });

    assert.equal(late.renewalState, 'overdue');
    assert.equal(late.daysUntilRenewal, -11);
    assert.equal((await asha.subscriptions()).length, 2);
  });

  const invalid = [
    ['name', { name: '' }, /required/],
    ['name', { name: '   ' }, /required/],
    ['name', { name: 'x'.repeat(61) }, /60 characters/],
    ['name', { name: 5 }, /must be text/],
    ['cost', { cost: 0 }, /greater than 0/],
    ['cost', { cost: -5 }, /greater than 0/],
    ['cost', { cost: 10_000_001 }, /cannot be more than/],
    ['cost', { cost: 10.123 }, /2 decimal/],
    ['cost', { cost: '649' }, /must be a number/],
    ['cycle', { cycle: 'Weekly' }, /one of: Monthly, Yearly/],
    ['nextRenewal', { nextRenewal: '' }, /required/],
    ['nextRenewal', { nextRenewal: '2026-02-30' }, /valid date/],
    ['nextRenewal', { nextRenewal: '10/12/2026' }, /valid date/],
    ['nextRenewal', { nextRenewal: '1899-12-31' }, /between 1900 and 2100/],
    ['nextRenewal', { nextRenewal: '2101-01-01' }, /between 1900 and 2100/],
    ['autoRenew', { autoRenew: 'yes' }, /true or false/],
  ];
  for (const [field, extra, message] of invalid) {
    test(`rejects ${field} ${JSON.stringify(extra[field])}`, async (t) => {
      const { signUp } = await startSubscriptionApp(t);
      const asha = await signUp();

      const res = await asha.as('POST', '/subscriptions', sampleSubscription(extra));

      assert.equal(res.status, 400);
      assert.equal(res.error.code, 'VALIDATION_ERROR');
      assert.match(res.error.fields[field], message);
      assert.deepEqual(await asha.subscriptions(), []);
    });
  }

  test('reports every missing field', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();

    const res = await asha.as('POST', '/subscriptions', {});

    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.error.fields).sort(), [
      'cost',
      'cycle',
      'name',
      'nextRenewal',
    ]);
  });

  test('accepts the largest amount with paise', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();

    const big = await asha.addSubscription({ cost: 10_000_000 });
    const paise = await asha.addSubscription({ cost: 99999.99 });

    assert.equal(big.cost, 10_000_000);
    assert.equal(paise.cost, 99999.99);
  });

  test('refuses fields the server controls', async (t) => {
    const { signUp, store } = await startSubscriptionApp(t);
    const asha = await signUp();
    const ben = await signUp('Ben');
    const forbidden = {
      id: 'chosen-id',
      userId: ben.user.id,
      createdAt: '2000-01-01T00:00:00.000Z',
      updatedAt: '2000-01-01T00:00:00.000Z',
      renewalState: 'today',
      monthlyCost: 1,
    };

    const res = await asha.as('POST', '/subscriptions', sampleSubscription(forbidden));

    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.error.fields).sort(), Object.keys(forbidden).sort());
    assert.equal(await store.repos.subscriptions.count(ben.user.id), 0);
    assert.equal(await store.repos.subscriptions.count(asha.user.id), 0);
  });
});

describe('GET /api/subscriptions', () => {
  test('lists soonest renewal first, keeping creation order for ties', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    await asha.addSubscription({ name: 'later', nextRenewal: '2027-03-01' });
    await asha.addSubscription({ name: 'overdue', nextRenewal: '2026-11-01' });
    await asha.addSubscription({ name: 'tie one', nextRenewal: '2026-12-10' });
    await asha.addSubscription({ name: 'tie two', nextRenewal: '2026-12-10' });

    const names = (await asha.subscriptions()).map((s) => s.name);

    assert.deepEqual(names, ['overdue', 'tie one', 'tie two', 'later']);
  });

  test('filters by billing cycle', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    await asha.addSubscription({ name: 'm' });
    await asha.addSubscription({ name: 'y', cycle: 'Yearly' });

    assert.deepEqual((await asha.subscriptions('?cycle=Yearly')).map((s) => s.name), ['y']);
    assert.deepEqual((await asha.subscriptions('?cycle=Monthly')).map((s) => s.name), ['m']);
    assert.equal((await asha.subscriptions()).length, 2);
  });

  test('rejects an unknown cycle or query field', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();

    const cycle = await asha.as('GET', '/subscriptions?cycle=Weekly');
    const extra = await asha.as('GET', '/subscriptions?userId=1');

    assert.equal(cycle.status, 400);
    assert.match(cycle.error.fields.cycle, /one of: Monthly, Yearly/);
    assert.equal(extra.status, 400);
  });

  test('lists nothing for a new account', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();

    assert.deepEqual(await asha.subscriptions(), []);
  });

  test('gets one subscription by id', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription();

    const res = await asha.as('GET', `/subscriptions/${sub.id}`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.data.subscription, sub);
  });

  test('follows the user’s time zone for today', async (t) => {
    const { signUp, time } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription({ nextRenewal: '2026-12-01' });
    assert.equal(sub.renewalState, 'today');

    // 20:00 UTC on 1 December is already 2 December in India.
    time.now = Date.parse('2026-12-01T20:00:00Z');
    assert.equal((await asha.subscriptions())[0].renewalState, 'overdue');
  });
});

describe('PATCH /api/subscriptions/:id', () => {
  test('changes only the fields sent', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription();

    const res = await asha.as('PATCH', `/subscriptions/${sub.id}`, { cost: 700 });

    assert.equal(res.status, 200);
    assert.equal(res.data.subscription.cost, 700);
    assert.equal(res.data.subscription.name, 'Netflix');
    assert.equal(res.data.subscription.autoRenew, true);
    assert.equal(res.data.subscription.nextRenewal, '2026-12-10');
    assert.equal(res.data.subscription.createdAt, sub.createdAt);
  });

  test('toggles auto-renew without touching the date', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription();

    const off = await asha.as('PATCH', `/subscriptions/${sub.id}`, { autoRenew: false });
    const on = await asha.as('PATCH', `/subscriptions/${sub.id}`, { autoRenew: true });

    assert.equal(off.data.subscription.autoRenew, false);
    assert.equal(on.data.subscription.autoRenew, true);
    assert.equal(on.data.subscription.nextRenewal, '2026-12-10');
  });

  test('rejects empty, invalid and protected changes', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const ben = await signUp('Ben');
    const sub = await asha.addSubscription();
    const patch = (body) => asha.as('PATCH', `/subscriptions/${sub.id}`, body);

    assert.equal((await patch({})).error.fields.body, 'Send at least one field to change');
    assert.equal((await patch({ cost: 0 })).status, 400);
    assert.equal((await patch({ cycle: 'Daily' })).status, 400);
    assert.equal((await patch({ userId: ben.user.id })).status, 400);
    assert.equal((await patch({ id: 'other' })).status, 400);
    assert.deepEqual(await asha.subscriptions(), [sub]);
  });

  test('puts back an earlier date exactly, as Undo does', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription({ nextRenewal: '2026-01-31' });
    const renewed = await asha.renew(sub);
    assert.equal(renewed.data.subscription.nextRenewal, '2026-02-28');

    const undo = await asha.as('PATCH', `/subscriptions/${sub.id}`, {
      nextRenewal: renewed.data.previousRenewal,
    });

    assert.equal(undo.data.subscription.nextRenewal, '2026-01-31');
  });
});

describe('DELETE /api/subscriptions/:id', () => {
  test('deletes the subscription and says which one', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription();

    const res = await asha.as('DELETE', `/subscriptions/${sub.id}`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { deletedSubscriptionId: sub.id });
    assert.deepEqual(await asha.subscriptions(), []);
    assert.equal((await asha.as('DELETE', `/subscriptions/${sub.id}`)).status, 404);
  });
});

describe('PATCH /api/subscriptions/:id/renew', () => {
  test('moves a monthly plan one month and a yearly plan one year', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const monthly = await asha.addSubscription({ nextRenewal: '2026-12-10' });
    const yearly = await asha.addSubscription({ cycle: 'Yearly', nextRenewal: '2026-12-10' });

    const m = await asha.renew(monthly);
    const y = await asha.renew(yearly);

    assert.equal(m.status, 200);
    assert.equal(m.data.subscription.nextRenewal, '2027-01-10');
    assert.equal(m.data.previousRenewal, '2026-12-10');
    assert.equal(y.data.subscription.nextRenewal, '2027-12-10');
    assert.deepEqual(Object.keys(m.data.subscription).sort(), PUBLIC_FIELDS);
  });

  test('keeps the day inside shorter months and leap years', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const jan = await asha.addSubscription({ nextRenewal: '2026-01-31' });
    const leap = await asha.addSubscription({ nextRenewal: '2028-01-31' });
    const yearlyLeap = await asha.addSubscription({ cycle: 'Yearly', nextRenewal: '2028-02-29' });

    assert.equal((await asha.renew(jan)).data.subscription.nextRenewal, '2026-02-28');
    assert.equal((await asha.renew(leap)).data.subscription.nextRenewal, '2028-02-29');
    assert.equal((await asha.renew(yearlyLeap)).data.subscription.nextRenewal, '2029-02-28');
  });

  test('renews only one cycle even when far overdue', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription({ nextRenewal: '2026-01-10' });

    const res = await asha.renew(sub);

    assert.equal(res.data.subscription.nextRenewal, '2026-02-10');
    assert.equal(res.data.subscription.renewalState, 'overdue');
  });

  test('works with auto-renew off and leaves it unchanged', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription({ autoRenew: false });

    const res = await asha.renew(sub);

    assert.equal(res.status, 200);
    assert.equal(res.data.subscription.autoRenew, false);
  });

  test('never renews by itself, even when the date has passed', async (t) => {
    const { signUp, time } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription({ autoRenew: true, nextRenewal: '2026-12-01' });

    time.now += 20 * 60 * 60 * 1000; // 2 December in India; the login is still valid
    const [later] = await asha.subscriptions();
    await asha.summary();

    assert.equal(later.nextRenewal, sub.nextRenewal);
    assert.equal(later.renewalState, 'overdue');
  });

  test('refuses to go past 2100 and changes nothing', async (t) => {
    const { signUp, store } = await startSubscriptionApp(t);
    const asha = await signUp();
    const edge = await asha.addSubscription({ nextRenewal: '2100-12-31', cycle: 'Yearly' });
    const monthlyEdge = await asha.addSubscription({ nextRenewal: '2100-12-15' });
    const ok = await asha.addSubscription({ nextRenewal: '2099-12-31', cycle: 'Yearly' });
    const history = await asha.history();

    const a = await asha.renew(edge);
    const b = await asha.renew(monthlyEdge);
    const c = await asha.renew(ok);

    assert.equal(a.status, 409);
    assert.equal(a.error.code, 'SUBSCRIPTION_RENEWAL_LIMIT');
    assert.equal(b.status, 409);
    assert.equal(c.status, 200);
    assert.equal(c.data.subscription.nextRenewal, '2100-12-31');
    const stored = await store.repos.subscriptions.findById(asha.user.id, edge.id);
    assert.equal(stored.nextRenewal, '2100-12-31');
    assert.equal((await asha.history()).length, history.length + 1); // only the successful renewal
  });

  test('takes no input', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription();

    const res = await asha.as('PATCH', `/subscriptions/${sub.id}/renew`, { nextRenewal: '2030-01-01' });

    assert.equal(res.status, 400);
    assert.equal((await asha.subscriptions())[0].nextRenewal, '2026-12-10');
  });

  test('two renewals at once never both land on the same date', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription({ nextRenewal: '2026-12-10' });

    const results = await Promise.all([asha.renew(sub), asha.renew(sub)]);

    const dates = results.filter((r) => r.status === 200).map((r) => r.data.subscription.nextRenewal);
    assert.equal(new Set(dates).size, dates.length);
    assert.equal((await asha.subscriptions())[0].nextRenewal, dates.sort().at(-1));
    for (const r of results.filter((r) => r.status !== 200)) {
      assert.equal(r.error.code, 'SUBSCRIPTION_CHANGED');
    }
  });

  test('fails with a conflict if the date changed during the renewal', async (t) => {
    const control = { interfere: null };
    const { signUp, store } = await startSubscriptionApp(t, {
      wrapStore: (inner) => ({
        ...inner,
        transaction: (work) =>
          inner.transaction((repos) =>
            work({
              ...repos,
              subscriptions: {
                ...repos.subscriptions,
                // Another request changes the date just before this renewal saves.
                update: async (...args) => {
                  await control.interfere?.(repos);
                  return repos.subscriptions.update(...args);
                },
              },
            }),
          ),
      }),
    });
    const asha = await signUp();
    const sub = await asha.addSubscription();
    const history = await asha.history();
    control.interfere = (repos) =>
      repos.subscriptions.update(asha.user.id, sub.id, { nextRenewal: '2026-12-20' });

    const res = await asha.renew(sub);
    control.interfere = null;

    assert.equal(res.status, 409);
    assert.equal(res.error.code, 'SUBSCRIPTION_CHANGED');
    const stored = await store.repos.subscriptions.findById(asha.user.id, sub.id);
    // The failed request rolls back everything it did, including the simulated interference.
    assert.equal(stored.nextRenewal, '2026-12-10');
    assert.equal((await asha.history()).length, history.length);
  });
});

describe('GET /api/subscriptions/summary', () => {
  test('is empty for a new account', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();

    const summary = await asha.summary();

    assert.equal(summary.count, 0);
    assert.equal(summary.monthlyTotal, 0);
    assert.equal(summary.yearlyTotal, 0);
    assert.equal(summary.renewingSoonCount, 0);
    assert.deepEqual(summary.renewingSoon, []);
    assert.equal(summary.overdueCount, 0);
    assert.equal(summary.renewingSoonDays, 7);
  });

  test('totals monthly and yearly plans together', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    await asha.addSubscription({ name: 'Netflix', cost: 649, nextRenewal: '2026-12-06' });
    await asha.addSubscription({ name: 'Spotify', cost: 119, nextRenewal: '2026-12-15' });
    await asha.addSubscription({ name: 'YouTube', cost: 1290, cycle: 'Yearly', nextRenewal: '2027-03-31' });
    await asha.addSubscription({ name: 'Prime', cost: 1499, cycle: 'Yearly', autoRenew: false, nextRenewal: '2027-06-15' });

    const summary = await asha.summary();

    assert.equal(summary.count, 4);
    assert.equal(summary.yearlyTotal, 12005);
    assert.equal(summary.monthlyTotal, 1000.42);
    assert.deepEqual(summary.byCycle.Monthly, { count: 2, monthlyTotal: 768, yearlyTotal: 9216 });
    assert.deepEqual(summary.byCycle.Yearly, { count: 2, monthlyTotal: 232.42, yearlyTotal: 2789 });
  });

  test('lists renewals from today to 7 days away, and counts overdue ones apart', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    await asha.addSubscription({ name: 'overdue', nextRenewal: '2026-11-30' });
    await asha.addSubscription({ name: 'day 7', nextRenewal: '2026-12-08' });
    await asha.addSubscription({ name: 'today', nextRenewal: '2026-12-01' });
    await asha.addSubscription({ name: 'day 8', nextRenewal: '2026-12-09' });
    await asha.addSubscription({ name: 'day 3', nextRenewal: '2026-12-04' });

    const summary = await asha.summary();

    assert.deepEqual(summary.renewingSoon.map((s) => s.name), ['today', 'day 3', 'day 7']);
    assert.equal(summary.renewingSoonCount, 3);
    assert.equal(summary.overdueCount, 1);
    assert.equal(summary.count, 5);
  });

  test('is not mistaken for a subscription id, and takes no query', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();

    assert.equal((await asha.as('GET', '/subscriptions/summary')).status, 200);
    assert.equal((await asha.as('GET', '/subscriptions/summary?cycle=Monthly')).status, 400);
  });

  test('counts only the signed-in user’s subscriptions', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await asha.addSubscription({ cost: 100 });
    await ben.addSubscription({ cost: 5000 });

    assert.equal((await asha.summary()).monthlyTotal, 100);
    assert.equal((await ben.summary()).monthlyTotal, 5000);
  });
});

describe('subscription activity', () => {
  test('records added, updated, renewed and deleted with the service name', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();

    const sub = await asha.addSubscription({ name: 'Netflix' });
    await asha.as('PATCH', `/subscriptions/${sub.id}`, { name: 'Netflix Premium' });
    await asha.renew(sub);
    await asha.as('DELETE', `/subscriptions/${sub.id}`);

    const history = await asha.history();
    assert.deepEqual(
      history.map(({ type, action, title, itemId }) => ({ type, action, title, itemId })),
      [
        { type: 'subscription', action: 'added', title: 'Netflix', itemId: sub.id },
        { type: 'subscription', action: 'updated', title: 'Netflix Premium', itemId: sub.id },
        { type: 'subscription', action: 'renewed', title: 'Netflix Premium', itemId: sub.id },
        { type: 'subscription', action: 'deleted', title: 'Netflix Premium', itemId: sub.id },
      ],
    );
  });

  test('records nothing for rejected or failed requests', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription();
    const before = (await asha.history()).length;

    await asha.as('POST', '/subscriptions', sampleSubscription({ cost: 0 }));
    await asha.as('PATCH', `/subscriptions/${sub.id}`, {});
    await asha.as('PATCH', '/subscriptions/missing/renew');
    await asha.as('DELETE', '/subscriptions/missing');

    assert.equal((await asha.history()).length, before);
  });
});

describe('subscription security', () => {
  test('requires a valid login on every route', async (t) => {
    const { call, signUp, time } = await startSubscriptionApp(t);
    const asha = await signUp();
    const sub = await asha.addSubscription();
    const assertAllRejected = async (token) => {
      for (const [method, path] of routes(sub.id)) {
        const res = await call(method, path, { token });
        assert.equal(res.status, 401, `${method} ${path}`);
        assert.equal(res.error.code, 'UNAUTHORIZED');
        assert.ok(!res.text.includes(sub.name));
      }
    };

    await assertAllRejected(undefined);
    await assertAllRejected(`${asha.token}x`);
    await asha.as('POST', '/auth/logout');
    await assertAllRejected(asha.token);
    time.now += 25 * 60 * 60 * 1000;
    await assertAllRejected(asha.token);
  });

  test('hides other users’ subscriptions exactly like missing ones', async (t) => {
    const { signUp } = await startSubscriptionApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    const sub = await asha.addSubscription();
    const before = await asha.subscriptions();
    const historyBefore = await asha.history();

    for (const [method, path, body] of [
      ['GET', `/subscriptions/${sub.id}`],
      ['PATCH', `/subscriptions/${sub.id}`, { cost: 1 }],
      ['PATCH', `/subscriptions/${sub.id}/renew`],
      ['DELETE', `/subscriptions/${sub.id}`],
    ]) {
      const foreign = await ben.as(method, path, body);
      const missing = await ben.as(method, path.replace(sub.id, 'missing-id'), body);
      assert.equal(foreign.status, 404, `${method} ${path}`);
      assert.equal(foreign.error.code, 'SUBSCRIPTION_NOT_FOUND');
      assert.deepEqual(foreign.error, missing.error);
    }

    assert.deepEqual(await ben.subscriptions(), []);
    assert.deepEqual(await asha.subscriptions(), before);
    assert.deepEqual(await asha.history(), historyBefore);
    assert.deepEqual(await ben.history(), []);
  });

  test('removes a user’s subscriptions with the account, and nobody else’s', async (t) => {
    const { signUp, store } = await startSubscriptionApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await asha.addSubscription();
    await ben.addSubscription();

    await asha.as('DELETE', '/auth/me', { password: asha.password });

    assert.equal(await store.repos.subscriptions.count(asha.user.id), 0);
    assert.equal(await store.repos.subscriptions.count(ben.user.id), 1);
  });

  // Simulates a logout or deletion that lands after authentication but before saving.
  const interruptions = {
    logout: (users, id) => users.update(id, { tokenVersion: 99 }),
    'account deletion': (users, id) => users.delete(id),
  };
  const changes = {
    create: () => ['POST', '/subscriptions', sampleSubscription()],
    update: (existing) => ['PATCH', `/subscriptions/${existing.id}`, { name: 'Changed' }],
    delete: (existing) => ['DELETE', `/subscriptions/${existing.id}`],
    renew: (existing) => ['PATCH', `/subscriptions/${existing.id}/renew`],
  };
  for (const [event, interrupt] of Object.entries(interruptions)) {
    for (const [change, request] of Object.entries(changes)) {
      test(`saves nothing if a ${event} happens during ${change}`, async (t) => {
        const control = { interrupt: null };
        const { signUp, store } = await startSubscriptionApp(t, {
          wrapStore: (inner) => ({
            ...inner,
            transaction: async (work) => {
              await control.interrupt?.();
              return inner.transaction(work);
            },
          }),
        });
        const asha = await signUp();
        const existing = await asha.addSubscription();
        const subscriptions = await store.repos.subscriptions.list(asha.user.id);
        const history = await asha.history();
        control.interrupt = () => interrupt(store.repos.users, asha.user.id);

        const res = await asha.as(...request(existing));

        assert.equal(res.status, 401);
        assert.deepEqual(await store.repos.subscriptions.list(asha.user.id), subscriptions);
        assert.deepEqual(await asha.history(), history);
      });
    }
  }

  test('a failed history write undoes the whole change', async (t) => {
    const control = { fail: false };
    const { signUp, store } = await startSubscriptionApp(t, {
      wrapStore: (inner) => ({
        ...inner,
        transaction: (work) =>
          inner.transaction((repos) =>
            work({
              ...repos,
              activity: {
                ...repos.activity,
                create: async (...args) => {
                  if (control.fail) throw new Error('history is down');
                  return repos.activity.create(...args);
                },
              },
            }),
          ),
      }),
    });
    const asha = await signUp();
    const sub = await asha.addSubscription();
    control.fail = true;

    const res = await asha.renew(sub);

    assert.equal(res.status, 500);
    const stored = await store.repos.subscriptions.findById(asha.user.id, sub.id);
    assert.equal(stored.nextRenewal, '2026-12-10');
  });
});

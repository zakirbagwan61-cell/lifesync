// Paying, reopening and monthly recurrence. The reopening cases follow the frontend's
// utils/bills.test.js, except that only the linked next bill may be removed.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { startBillApp } from '../test-support/billTestApp.js';

async function setup(t, options) {
  const app = await startBillApp(t, options);
  const asha = await app.signUp();
  const monthly = (extra) => asha.add({ recurring: true, ...extra });
  const ids = async () => (await asha.bills()).map((b) => b.id).sort();
  return { ...app, asha, monthly, ids };
}

describe('PATCH /api/bills/:id/pay', () => {
  test('marks a bill paid today without creating another', async (t) => {
    const { asha } = await setup(t);
    const bill = await asha.add();

    const res = await asha.pay(bill);

    assert.equal(res.status, 200);
    assert.equal(res.data.bill.status, 'paid');
    assert.equal(res.data.bill.paidAt, '2026-12-01');
    assert.equal(res.data.bill.dueState, 'paid');
    assert.equal(res.data.nextBill, null);
    assert.equal((await asha.bills()).length, 1);
  });

  test('creates next month’s bill for a recurring bill', async (t) => {
    const { asha, monthly } = await setup(t);
    const bill = await monthly({ amount: 8_388_608.46 });

    const { data } = await asha.pay(bill);

    const { title, category, amount, dueDate, recurring, status, paidAt } = data.nextBill;
    assert.deepEqual(
      { title, category, amount, dueDate, recurring, status, paidAt },
      {
        title: 'Rent',
        category: 'Rent',
        amount: 8_388_608.46,
        dueDate: '2027-01-10',
        recurring: true,
        status: 'pending',
        paidAt: null,
      },
    );
    assert.notEqual(data.nextBill.id, bill.id);
    assert.ok(!('generatedFromId' in data.nextBill));
    assert.equal((await asha.bills()).length, 2);
  });

  test('uses each user’s time zone for the payment date', async (t) => {
    const { time, signUp } = await startBillApp(t);
    // 20:00 UTC on New Year’s Eve: already 2027 in India, not yet in New York.
    time.now = Date.parse('2026-12-31T20:00:00Z');
    const india = await signUp('Chitra');
    const york = await signUp('Dev');
    await york.as('PATCH', '/auth/me', { timeZone: 'America/New_York' });

    const inIndia = await india.pay(await india.add());
    const inYork = await york.pay(await york.add());

    assert.equal(inIndia.data.bill.paidAt, '2027-01-01');
    assert.equal(inYork.data.bill.paidAt, '2026-12-31');
  });

  const months = [
    ['2027-01-31', '2027-02-28'],
    ['2028-01-31', '2028-02-29'],
    ['2026-12-31', '2027-01-31'],
    ['2026-03-31', '2026-04-30'],
    ['2028-02-29', '2028-03-29'],
  ];
  for (const [due, next] of months) {
    test(`moves ${due} to ${next}`, async (t) => {
      const { asha, monthly } = await setup(t);
      const res = await asha.pay(await monthly({ dueDate: due }));
      assert.equal(res.data.nextBill.dueDate, next);
    });
  }

  test('keeps the shorter day in later months, as the frontend does', async (t) => {
    const { asha, monthly } = await setup(t);
    const february = (await asha.pay(await monthly({ dueDate: '2027-01-31' }))).data.nextBill;

    const march = (await asha.pay(february)).data.nextBill;

    assert.equal(march.dueDate, '2027-03-28');
  });

  test('follows the old due date when paid late', async (t) => {
    const { asha, monthly } = await setup(t);

    const res = await asha.pay(await monthly({ dueDate: '2026-09-15' }));

    assert.equal(res.data.nextBill.dueDate, '2026-10-15');
    assert.equal(res.data.nextBill.dueState, 'overdue');
  });

  test('creates no bill beyond the year 2100', async (t) => {
    const { asha, monthly } = await setup(t);

    const last = await asha.pay(await monthly({ dueDate: '2100-12-01' }));
    const before = await asha.pay(await monthly({ dueDate: '2100-11-30' }));

    assert.equal(last.status, 200);
    assert.equal(last.data.bill.status, 'paid');
    assert.equal(last.data.nextBill, null);
    assert.equal(before.data.nextBill.dueDate, '2100-12-30');
  });

  test('refuses to pay twice and changes nothing', async (t) => {
    const { asha, monthly, time } = await setup(t);
    const bill = await monthly();
    await asha.pay(bill);
    const before = await asha.bills();
    time.now += 60 * 1000;

    const res = await asha.pay(bill);

    assert.equal(res.status, 409);
    assert.equal(res.error.code, 'BILL_ALREADY_PAID');
    assert.deepEqual(await asha.bills(), before);
    assert.equal((await asha.history()).length, 2);
  });

  test('creates only one next bill when payments arrive together', async (t) => {
    const { asha, monthly } = await setup(t);
    const bill = await monthly();

    const results = await Promise.all([asha.pay(bill), asha.pay(bill), asha.pay(bill)]);

    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
    assert.equal((await asha.bills()).length, 2);
    assert.equal((await asha.history()).filter((e) => e.action === 'paid').length, 1);
  });

  test('rejects any input, such as a chosen payment date', async (t) => {
    const { asha, monthly } = await setup(t);
    const bill = await monthly();

    for (const action of ['pay', 'reopen']) {
      const res = await asha.as('PATCH', `/bills/${bill.id}/${action}`, { paidAt: '2000-01-01' });
      assert.equal(res.status, 400);
      assert.equal(res.error.fields.paidAt, 'Unknown field');
    }
    assert.equal((await asha.as('PATCH', `/bills/${bill.id}/pay`, {})).status, 200);
  });
});

describe('PATCH /api/bills/:id/reopen', () => {
  test('clears the payment and removes the untouched next bill', async (t) => {
    const { asha, monthly, ids } = await setup(t);
    const bill = await monthly();
    const { nextBill } = (await asha.pay(bill)).data;

    const res = await asha.reopen(bill);

    assert.equal(res.status, 200);
    assert.equal(res.data.bill.status, 'pending');
    assert.equal(res.data.bill.paidAt, null);
    assert.equal(res.data.removedBillId, nextBill.id);
    assert.deepEqual(await ids(), [bill.id]);
    assert.deepEqual((await asha.as('GET', '/bills/history')).data.bills, []);
  });

  test('uses month-end rules when checking the next bill', async (t) => {
    const { asha, monthly, ids } = await setup(t);
    const bill = await monthly({ dueDate: '2027-01-31' });
    await asha.pay(bill);

    await asha.reopen(bill);

    assert.deepEqual(await ids(), [bill.id]);
  });

  for (const [change, edit] of [
    ['name', { title: 'New landlord' }],
    ['category', { category: 'Other' }],
    ['amount', { amount: 16000 }],
    ['due date', { dueDate: '2027-01-12' }],
    ['recurrence', { recurring: false }],
  ]) {
    test(`keeps a next bill whose ${change} was edited, and adds no second one`, async (t) => {
      const { asha, monthly, ids } = await setup(t);
      const bill = await monthly();
      const { nextBill } = (await asha.pay(bill)).data;
      await asha.as('PATCH', `/bills/${nextBill.id}`, edit);

      const reopened = await asha.reopen(bill);
      const paidAgain = await asha.pay(bill);

      assert.equal(reopened.data.removedBillId, null);
      assert.equal(paidAgain.data.nextBill, null);
      assert.deepEqual(await ids(), [bill.id, nextBill.id].sort());
    });
  }

  test('keeps a next bill that has been paid', async (t) => {
    const { asha, monthly } = await setup(t);
    const bill = await monthly();
    const second = (await asha.pay(bill)).data.nextBill;
    const third = (await asha.pay(second)).data.nextBill;

    const reopened = await asha.reopen(bill);
    const paidAgain = await asha.pay(bill);

    assert.equal(reopened.data.removedBillId, null);
    assert.equal(paidAgain.data.nextBill, null);
    assert.deepEqual(
      (await asha.bills()).map((b) => b.id),
      [bill.id, second.id, third.id],
    );
  });

  test('never removes a matching bill the user added themselves', async (t) => {
    const { asha, monthly, ids } = await setup(t);
    const bill = await monthly();
    // Added first, so a rule that matched details alone would remove this one.
    const own = await monthly({ dueDate: '2027-01-10' });
    await asha.pay(bill);

    await asha.reopen(bill);

    assert.deepEqual(await ids(), [bill.id, own.id].sort());
  });

  test('creates the next bill again after the linked one was removed or deleted', async (t) => {
    const { asha, monthly } = await setup(t);
    const bill = await monthly();
    const first = (await asha.pay(bill)).data.nextBill;
    await asha.reopen(bill);

    const second = (await asha.pay(bill)).data.nextBill;
    await asha.as('DELETE', `/bills/${second.id}`);
    await asha.reopen(bill);
    const third = (await asha.pay(bill)).data.nextBill;

    assert.equal(new Set([first.id, second.id, third.id]).size, 3);
    assert.equal((await asha.bills()).length, 2);
  });

  test('leaves the next bill when recurrence was switched off after paying', async (t) => {
    const { asha, monthly, ids } = await setup(t);
    const bill = await monthly();
    const { nextBill } = (await asha.pay(bill)).data;
    await asha.as('PATCH', `/bills/${bill.id}`, { recurring: false });

    const res = await asha.reopen(bill);

    assert.equal(res.data.removedBillId, null);
    assert.deepEqual(await ids(), [bill.id, nextBill.id].sort());
  });

  test('does not touch other bills when reopening a one-off bill', async (t) => {
    const { asha, monthly, ids } = await setup(t);
    const bill = await asha.add();
    const similar = await monthly({ dueDate: '2027-01-10' });
    await asha.pay(bill);

    await asha.reopen(bill);

    assert.deepEqual(await ids(), [bill.id, similar.id].sort());
  });

  test('keeps other months when the original bill is deleted', async (t) => {
    const { asha, monthly, ids } = await setup(t);
    const bill = await monthly();
    const { nextBill } = (await asha.pay(bill)).data;

    await asha.as('DELETE', `/bills/${bill.id}`);

    assert.deepEqual(await ids(), [nextBill.id]);
  });

  test('refuses to reopen an unpaid bill, even twice at once', async (t) => {
    const { asha, monthly } = await setup(t);
    const bill = await monthly();

    const unpaid = await asha.reopen(bill);
    await asha.pay(bill);
    const together = await Promise.all([asha.reopen(bill), asha.reopen(bill)]);

    assert.equal(unpaid.status, 409);
    assert.equal(unpaid.error.code, 'BILL_NOT_PAID');
    assert.deepEqual(together.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await asha.history()).filter((e) => e.action === 'reopened').length, 1);
  });
});

describe('all or nothing', () => {
  // Makes the history entry, the last step of every change, fail on demand.
  const failingActivity = (control) => (store) => ({
    ...store,
    transaction: (work) =>
      store.transaction((repos) =>
        work({
          ...repos,
          activity: {
            ...repos.activity,
            create: async (...args) => {
              if (control.fail) throw new Error('storage failed');
              return repos.activity.create(...args);
            },
          },
        }),
      ),
  });

  test('saves nothing when any step of a change fails', async (t) => {
    const control = { fail: false };
    const { asha, monthly, store, logs } = await setup(t, {
      wrapStore: failingActivity(control),
    });
    const unpaid = await monthly({ title: 'unpaid' });
    const paid = await monthly({ title: 'paid' });
    await asha.pay(paid);
    const snapshot = async () => ({
      bills: await store.repos.bills.list(asha.user.id),
      activity: await asha.history(),
    });
    const before = await snapshot();
    control.fail = true;

    for (const [method, path, body] of [
      ['POST', '/bills', { title: 'x', category: 'Other', amount: 1, dueDate: '2026-12-10' }],
      ['PATCH', `/bills/${unpaid.id}`, { amount: 5 }],
      ['DELETE', `/bills/${unpaid.id}`],
      ['PATCH', `/bills/${unpaid.id}/pay`],
      ['PATCH', `/bills/${paid.id}/reopen`],
    ]) {
      const res = await asha.as(method, path, body);
      assert.equal(res.status, 500, `${method} ${path}`);
      assert.equal(res.error.message, 'Something went wrong');
      assert.deepEqual(await snapshot(), before, `${method} ${path}`);
    }
    assert.equal(logs.length, 5);
  });
});

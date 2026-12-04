// Bill rules: reading, changing, paying, reopening and monthly recurrence.
import { addMonths, dateInZone, daysBetween } from '../utils/dates.js';
import { HttpError } from '../utils/httpError.js';
import { createRecordLimits } from '../utils/recordLimits.js';
import { MAX_DATE } from '../validation/fields.js';
import { requireActiveUser } from './session.js';

const SOON_DAYS = 3; // the same window as the frontend's Bills page

// A bill that does not exist and another user's bill give exactly the same answer.
const notFound = () => new HttpError(404, 'BILL_NOT_FOUND', 'Bill not found');

export function dueState(bill, today) {
  if (bill.status === 'paid') return 'paid';
  const days = daysBetween(today, bill.dueDate);
  if (days < 0) return 'overdue';
  return days <= SOON_DAYS ? 'soon' : 'pending';
}

// The owner and the link between recurring bills stay inside the server.
const toPublicBill = (bill, today) => ({
  id: bill.id,
  title: bill.title,
  category: bill.category,
  amount: bill.amount,
  dueDate: bill.dueDate,
  recurring: bill.recurring,
  status: bill.status,
  paidAt: bill.paidAt,
  createdAt: bill.createdAt,
  updatedAt: bill.updatedAt,
  dueState: dueState(bill, today),
});

// Sorting is stable, so bills with the same date stay in the order they were created.
const earliestDueFirst = (a, b) => a.dueDate.localeCompare(b.dueDate);
const latestPaymentFirst = (a, b) => b.paidAt.localeCompare(a.paidAt);

export function createBillService({
  store,
  activity,
  clock = () => new Date(),
  recordLimits = createRecordLimits(),
}) {
  const todayFor = (user) => dateInZone(clock(), user.timeZone);

  async function findBill(bills, ownerId, id) {
    const bill = await bills.findById(ownerId, id);
    if (!bill) throw notFound();
    return bill;
  }

  const log = (repos, ownerId, action, bill) =>
    activity.record(
      ownerId,
      { type: 'bill', action, title: bill.title, itemId: bill.id },
      repos,
    );

  // Every change runs in one transaction that first confirms the session is still valid.
  const change = (session, work) =>
    store.transaction(async (repos) => {
      const user = await requireActiveUser(repos.users, session);
      return work({ repos, ownerId: user.id, today: todayFor(user) });
    });

  // Paying a recurring bill creates next month's bill, linked to the one that was paid.
  async function createNextBill(repos, ownerId, paid) {
    if (!paid.recurring) return null;
    // Paying again after a reopen must not add a second copy while the first is still there.
    if ((await repos.bills.count(ownerId, { generatedFromId: paid.id })) > 0) return null;

    const dueDate = addMonths(paid.dueDate, 1);
    if (dueDate > MAX_DATE) return null;

    // Refusing here undoes the whole payment: the transaction saves all of it or nothing.
    await recordLimits.ensureRoom(
      repos,
      ownerId,
      'bills',
      (most) =>
        `Paying this bill adds next month's bill, but you can keep at most ${most} bills. ` +
        'Delete a bill or turn off monthly repeat, then pay again',
    );

    return repos.bills.create(ownerId, {
      title: paid.title,
      category: paid.category,
      amount: paid.amount,
      dueDate,
      recurring: true,
      status: 'pending',
      paidAt: null,
      generatedFromId: paid.id,
    });
  }

  // Reopening removes the linked next bill, but only if it is unpaid and its details are unchanged.
  // A bill the user added themselves has no link, so it is never removed.
  async function removeUntouchedNextBill(repos, ownerId, reopened) {
    if (!reopened.recurring) return null;
    const linked = await repos.bills.list(ownerId, {
      generatedFromId: reopened.id,
      status: 'pending',
    });
    const untouched = linked.find(
      (next) =>
        next.recurring &&
        next.title === reopened.title &&
        next.category === reopened.category &&
        next.amount === reopened.amount &&
        next.dueDate === addMonths(reopened.dueDate, 1),
    );
    if (!untouched) return null;
    await repos.bills.delete(ownerId, untouched.id);
    return untouched.id;
  }

  async function list(user, { status, category } = {}) {
    const where = {};
    if (category) where.category = category;
    if (status) where.status = status === 'paid' ? 'paid' : 'pending';

    const today = todayFor(user);
    const bills = (await store.repos.bills.list(user.id, where))
      .map((bill) => toPublicBill(bill, today))
      .filter((bill) => status !== 'overdue' || bill.dueState === 'overdue');
    return bills.sort(status === 'paid' ? latestPaymentFirst : earliestDueFirst);
  }

  return {
    list,

    history: (user, { category } = {}) => list(user, { status: 'paid', category }),

    async get(user, id) {
      return toPublicBill(await findBill(store.repos.bills, user.id, id), todayFor(user));
    },

    create: (session, data) =>
      change(session, async ({ repos, ownerId, today }) => {
        await recordLimits.ensureRoom(repos, ownerId, 'bills');
        const bill = await repos.bills.create(ownerId, {
          ...data,
          status: 'pending',
          paidAt: null,
          generatedFromId: null,
        });
        await log(repos, ownerId, 'added', bill);
        return toPublicBill(bill, today);
      }),

    update: (session, id, changes) =>
      change(session, async ({ repos, ownerId, today }) => {
        const bill = await repos.bills.update(ownerId, id, changes);
        if (!bill) throw notFound();
        await log(repos, ownerId, 'updated', bill);
        return toPublicBill(bill, today);
      }),

    remove: (session, id) =>
      change(session, async ({ repos, ownerId }) => {
        const bill = await repos.bills.delete(ownerId, id);
        if (!bill) throw notFound();
        await log(repos, ownerId, 'deleted', bill);
        return bill.id;
      }),

    pay: (session, id) =>
      change(session, async ({ repos, ownerId, today }) => {
        await findBill(repos.bills, ownerId, id);
        // The expected status makes a second payment fail, even if two arrive together.
        const paid = await repos.bills.update(
          ownerId,
          id,
          { status: 'paid', paidAt: today },
          { expect: { status: 'pending' } },
        );
        if (!paid) throw new HttpError(409, 'BILL_ALREADY_PAID', 'This bill is already paid');

        const next = await createNextBill(repos, ownerId, paid);
        await log(repos, ownerId, 'paid', paid);
        return {
          bill: toPublicBill(paid, today),
          nextBill: next && toPublicBill(next, today),
        };
      }),

    reopen: (session, id) =>
      change(session, async ({ repos, ownerId, today }) => {
        await findBill(repos.bills, ownerId, id);
        const reopened = await repos.bills.update(
          ownerId,
          id,
          { status: 'pending', paidAt: null },
          { expect: { status: 'paid' } },
        );
        if (!reopened) throw new HttpError(409, 'BILL_NOT_PAID', 'This bill is not paid');

        const removedBillId = await removeUntouchedNextBill(repos, ownerId, reopened);
        await log(repos, ownerId, 'reopened', reopened);
        return { bill: toPublicBill(reopened, today), removedBillId };
      }),
  };
}

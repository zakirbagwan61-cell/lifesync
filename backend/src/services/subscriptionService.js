// Subscription rules: reading, changing, renewing and totals.
import { dateInZone } from '../utils/dates.js';
import { HttpError } from '../utils/httpError.js';
import { createRecordLimits } from '../utils/recordLimits.js';
import {
  SUBSCRIPTION_SOON_DAYS,
  costPerMonth,
  costPerYear,
  describeRenewal,
  nextRenewalDate,
  totalCosts,
} from '../utils/subscriptionRenewal.js';
import { MAX_DATE } from '../validation/fields.js';
import { requireActiveUser } from './session.js';

// A subscription that does not exist and another user's subscription give exactly the same answer.
const notFound = () =>
  new HttpError(404, 'SUBSCRIPTION_NOT_FOUND', 'Subscription not found');

// The owner stays inside the server.
const toPublicSubscription = (subscription, today) => ({
  id: subscription.id,
  name: subscription.name,
  cost: subscription.cost,
  cycle: subscription.cycle,
  nextRenewal: subscription.nextRenewal,
  autoRenew: subscription.autoRenew,
  ...describeRenewal(subscription.nextRenewal, today),
  monthlyCost: costPerMonth(subscription),
  yearlyCost: costPerYear(subscription),
  createdAt: subscription.createdAt,
  updatedAt: subscription.updatedAt,
});

// Soonest renewal first. Sorting is stable, so ties keep creation order.
const soonestRenewalFirst = (a, b) => a.nextRenewal.localeCompare(b.nextRenewal);

export function createSubscriptionService({
  store,
  activity,
  clock = () => new Date(),
  recordLimits = createRecordLimits(),
}) {
  const todayFor = (user) => dateInZone(clock(), user.timeZone);

  const log = (repos, ownerId, action, subscription) =>
    activity.record(
      ownerId,
      { type: 'subscription', action, title: subscription.name, itemId: subscription.id },
      repos,
    );

  // Every change runs in one transaction that first confirms the session is still valid.
  const change = (session, work) =>
    store.transaction(async (repos) => {
      const user = await requireActiveUser(repos.users, session);
      return work({ repos, ownerId: user.id, today: todayFor(user) });
    });

  return {
    async list(user, { cycle } = {}) {
      const today = todayFor(user);
      const found = await store.repos.subscriptions.list(user.id, cycle ? { cycle } : {});
      return found.sort(soonestRenewalFirst).map((s) => toPublicSubscription(s, today));
    },

    async get(user, id) {
      const subscription = await store.repos.subscriptions.findById(user.id, id);
      if (!subscription) throw notFound();
      return toPublicSubscription(subscription, todayFor(user));
    },

    async summary(user) {
      const today = todayFor(user);
      const all = await store.repos.subscriptions.list(user.id);
      const described = all.map((s) => ({ s, ...describeRenewal(s.nextRenewal, today) }));
      // Renewals that already passed are not "coming up"; they are counted as overdue instead.
      const soon = described
        .filter((d) => d.daysUntilRenewal >= 0 && d.daysUntilRenewal <= SUBSCRIPTION_SOON_DAYS)
        .map((d) => d.s)
        .sort(soonestRenewalFirst);
      return {
        count: all.length,
        ...totalCosts(all),
        renewingSoonDays: SUBSCRIPTION_SOON_DAYS,
        renewingSoonCount: soon.length,
        renewingSoon: soon.map((s) => toPublicSubscription(s, today)),
        overdueCount: described.filter((d) => d.daysUntilRenewal < 0).length,
      };
    },

    create: (session, data) =>
      change(session, async ({ repos, ownerId, today }) => {
        await recordLimits.ensureRoom(repos, ownerId, 'subscriptions');
        const subscription = await repos.subscriptions.create(ownerId, data);
        await log(repos, ownerId, 'added', subscription);
        return toPublicSubscription(subscription, today);
      }),

    update: (session, id, changes) =>
      change(session, async ({ repos, ownerId, today }) => {
        const subscription = await repos.subscriptions.update(ownerId, id, changes);
        if (!subscription) throw notFound();
        await log(repos, ownerId, 'updated', subscription);
        return toPublicSubscription(subscription, today);
      }),

    remove: (session, id) =>
      change(session, async ({ repos, ownerId }) => {
        const subscription = await repos.subscriptions.delete(ownerId, id);
        if (!subscription) throw notFound();
        await log(repos, ownerId, 'deleted', subscription);
        return subscription.id;
      }),

    // Moves the date forward by exactly one billing cycle, however far in the past it is.
    renew: (session, id) =>
      change(session, async ({ repos, ownerId, today }) => {
        const existing = await repos.subscriptions.findById(ownerId, id);
        if (!existing) throw notFound();

        const nextRenewal = nextRenewalDate(existing.nextRenewal, existing.cycle);
        if (nextRenewal > MAX_DATE) {
          throw new HttpError(
            409,
            'SUBSCRIPTION_RENEWAL_LIMIT',
            'This subscription cannot be renewed past the year 2100',
          );
        }

        // The expected date makes two renewals from the same date fail instead of overwriting each other.
        const renewed = await repos.subscriptions.update(
          ownerId,
          id,
          { nextRenewal },
          { expect: { nextRenewal: existing.nextRenewal } },
        );
        if (!renewed) {
          throw new HttpError(
            409,
            'SUBSCRIPTION_CHANGED',
            'This subscription was changed at the same time. Please try again',
          );
        }

        await log(repos, ownerId, 'renewed', renewed);
        return {
          subscription: toPublicSubscription(renewed, today),
          previousRenewal: existing.nextRenewal,
        };
      }),
  };
}

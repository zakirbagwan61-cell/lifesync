// Reminder rules: what needs attention, and hiding (snoozing) a reminder for a few days.
// Reminders are worked out from the user's records on every request; only snoozes are stored.
import { addDays, dateInZone, daysBetween } from '../utils/dates.js';
import { HttpError } from '../utils/httpError.js';
import {
  COLLECTION_FOR_KIND,
  COMPLETED_LIMIT,
  buildAttention,
  buildReminders,
  groupReminders,
  isSnoozable,
  parseReminderId,
} from '../utils/reminders.js';
import { requireActiveUser } from './session.js';

// An item that does not exist and another user's item give exactly the same answer.
const reminderNotFound = () => new HttpError(404, 'REMINDER_NOT_FOUND', 'Reminder not found');
const snoozeNotFound = () => new HttpError(404, 'SNOOZE_NOT_FOUND', 'This reminder is not snoozed');

const toPublicSnooze = (snooze) => ({ reminderId: snooze.reminderId, snoozedUntil: snooze.until });

// A snooze still hides its reminder until its date arrives.
const stillHiding = (snooze, today) => daysBetween(today, snooze.until) > 0;

export function createReminderService({ store, clock = () => new Date() }) {
  const todayFor = (user) => dateInZone(clock(), user.timeZone);

  // Every record that can have a reminder, as { bills, documents, ... }.
  async function loadRecords(repos, ownerId) {
    const entries = await Promise.all(
      Object.values(COLLECTION_FOR_KIND).map(async (name) => [name, await repos[name].list(ownerId)]),
    );
    return Object.fromEntries(entries);
  }

  const snoozeMap = (snoozes, today) =>
    Object.fromEntries(
      snoozes.filter((s) => stillHiding(s, today)).map((s) => [s.reminderId, s.until]),
    );

  async function groupsFor(user, kind) {
    const today = todayFor(user);
    const { repos } = store;
    const records = await loadRecords(repos, user.id);
    const snoozes = snoozeMap(await repos.snoozes.list(user.id), today);
    const reminders = buildReminders(records, today).filter((r) => !kind || r.kind === kind);
    return groupReminders(reminders, snoozes, today);
  }

  // Snoozes that have ended, or whose item no longer exists, are removed whenever a snooze is
  // written or removed. Reads ignore them either way, so a stale snooze can never hide anything.
  async function pruneSnoozes(repos, ownerId, today) {
    const existing = new Set(buildReminders(await loadRecords(repos, ownerId), today).map((r) => r.id));
    for (const snooze of await repos.snoozes.list(ownerId)) {
      if (!stillHiding(snooze, today) || !existing.has(snooze.reminderId)) {
        await repos.snoozes.delete(ownerId, snooze.id);
      }
    }
  }

  // Every change runs in one transaction that first confirms the session is still valid.
  const change = (session, work) =>
    store.transaction(async (repos) => {
      const user = await requireActiveUser(repos.users, session);
      return work({ repos, ownerId: user.id, today: todayFor(user) });
    });

  return {
    async list(user, { kind } = {}) {
      const groups = await groupsFor(user, kind);
      const counts = Object.fromEntries(Object.entries(groups).map(([name, g]) => [name, g.length]));
      return { ...groups, completed: groups.completed.slice(0, COMPLETED_LIMIT), counts };
    },

    async attention(user, { kind } = {}) {
      return buildAttention(await groupsFor(user, kind));
    },

    // Snoozes that are still hiding a reminder that exists.
    async listSnoozes(user) {
      const today = todayFor(user);
      const { repos } = store;
      const existing = new Set(
        buildReminders(await loadRecords(repos, user.id), today).map((r) => r.id),
      );
      return (await repos.snoozes.list(user.id))
        .filter((s) => stillHiding(s, today) && existing.has(s.reminderId))
        .sort((a, b) => a.until.localeCompare(b.until))
        .map(toPublicSnooze);
    },

    // Hides a reminder for 1, 3, 7 or 30 days. Snoozing again replaces the earlier snooze.
    snooze: (session, reminderId, days) =>
      change(session, async ({ repos, ownerId, today }) => {
        const parsed = parseReminderId(reminderId);
        if (!parsed) throw reminderNotFound();
        const collection = COLLECTION_FOR_KIND[parsed.kind];
        const record = await repos[collection].findById(ownerId, parsed.sourceId);
        if (!record) throw reminderNotFound();

        const [reminder] = buildReminders({ [collection]: [record] }, today);
        if (!reminder || !isSnoozable(reminder)) {
          throw new HttpError(
            409,
            'REMINDER_NOT_SNOOZABLE',
            'Only an overdue or upcoming reminder can be snoozed',
          );
        }

        const until = addDays(today, days);
        const [existing] = await repos.snoozes.list(ownerId, { reminderId });
        const saved = existing
          ? await repos.snoozes.update(ownerId, existing.id, { until })
          : await repos.snoozes.create(ownerId, { reminderId, until });
        await pruneSnoozes(repos, ownerId, today);
        return toPublicSnooze(saved);
      }),

    unsnooze: (session, reminderId) =>
      change(session, async ({ repos, ownerId, today }) => {
        const found = (await repos.snoozes.list(ownerId, { reminderId })).filter((s) =>
          stillHiding(s, today),
        );
        if (found.length === 0) throw snoozeNotFound();
        await repos.snoozes.deleteMany(ownerId, { reminderId });
        await pruneSnoozes(repos, ownerId, today);
        return reminderId;
      }),
  };
}

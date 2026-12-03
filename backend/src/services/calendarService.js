// The calendar: every dated item from every module within a range of dates. It only reads.
import { dateInZone } from '../utils/dates.js';
import { COLLECTION_FOR_KIND, buildReminders } from '../utils/reminders.js';

export function createCalendarService({ store, clock = () => new Date() }) {
  // Every record that can appear on the calendar, all limited to this user.
  async function loadRecords(ownerId) {
    const entries = await Promise.all(
      Object.values(COLLECTION_FOR_KIND).map(async (name) => [
        name,
        await store.repos[name].list(ownerId),
      ]),
    );
    return Object.fromEntries(entries);
  }

  return {
    // The events are the same items reminders are made from, but snoozes and lead times do not
    // apply: a calendar shows everything on its date. Only stored dates appear; nothing is projected.
    async events(user, { from, to }) {
      const today = dateInZone(clock(), user.timeZone);
      const events = buildReminders(await loadRecords(user.id), today)
        .filter((event) => event.date >= from && event.date <= to)
        // Sorting is stable, so items on one date stay in kind order, then creation order.
        .sort((a, b) => a.date.localeCompare(b.date));
      return { from, to, today, events };
    },
  };
}

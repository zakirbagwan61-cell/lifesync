// Turning checked LocalStorage data into records for the backend. This file only rearranges values;
// it never touches storage.
//
// The IDs in an import are only used to connect its own parts: the backend gives every record a new
// ID. `ids` holds those new IDs, as { bill: Map(old -> new), document: Map, ... }. Maps are used so
// that an old ID such as "__proto__" is an ordinary key.
import { daysBetween } from './dates.js';
import { buildReminders, parseReminderId } from './reminders.js';

// The longest the app can snooze is 30 days; one extra day covers a difference in time zones.
export const MAX_SNOOZE_AHEAD_DAYS = 31;

// Picks the snoozes worth keeping. `snoozes` is a list of [reminderId, until] pairs and `records`
// are the imported records, still with their old IDs. A snooze is skipped when its reminder does not
// exist, when it has ended, or when it hides further ahead than the app allows.
export function selectSnoozes(snoozes, records, today) {
  const existing = new Set(buildReminders(records, today).map((reminder) => reminder.id));
  const kept = snoozes.filter(([reminderId, until]) => {
    const ahead = daysBetween(today, until);
    return existing.has(reminderId) && ahead > 0 && ahead <= MAX_SNOOZE_AHEAD_DAYS;
  });
  return { kept, skipped: snoozes.length - kept.length };
}

// "bill-<old id>" -> "bill-<new id>". Only for reminder IDs that selectSnoozes() kept.
export function remapReminderId(reminderId, ids) {
  const { kind, sourceId } = parseReminderId(reminderId);
  return `${kind}-${ids[kind].get(sourceId)}`;
}

// The history entries ready to be saved, oldest first (the import lists them newest first). An entry
// about an item that is not in the import, such as a deleted one, gets a new ID that points to
// nothing; the same old ID always gets the same new one. Entries without an item ID stay without.
export function prepareActivity(entries, ids, makeId) {
  const gone = new Map();
  const newItemId = (type, oldId) => {
    if (ids[type].has(oldId)) return ids[type].get(oldId);
    const key = `${type}-${oldId}`;
    if (!gone.has(key)) gone.set(key, makeId());
    return gone.get(key);
  };

  return [...entries].reverse().map(({ type, action, title, itemId, timestamp }) => ({
    type,
    action,
    title,
    ...(itemId === undefined || itemId === null ? {} : { itemId: newItemId(type, itemId) }),
    timestamp: new Date(timestamp).toISOString(),
  }));
}

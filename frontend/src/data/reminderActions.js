// The reminder snooze actions of API mode: the same names as in the LocalStorage data layer, but each
// sends one request through the write layer (context/AccountWrites.js) and returns a promise of its
// outcome. The server works out the date the snooze ends and removes snoozes that are over.
import { createTimeZoneStep } from './timeZone'
import { failed } from './writes'

// One key for every change to a reminder's snooze, so a snooze and an unsnooze can never be on their
// way at the same time.
export const snoozeKey = (reminderId) => `snoozes:${reminderId}`

const snoozePath = (reminderId) => `/reminders/snoozes/${encodeURIComponent(reminderId)}`

// `isPending(key)` answers for this moment, not for the last render: an Undo button keeps the
// functions it was given some seconds earlier.
export function createReminderActions({ api, write, isPending }) {
  // The server dates a snooze in the time zone saved on the account, so the browser's zone is saved
  // first. If that fails, the snooze is not sent.
  const sendTimeZone = createTimeZoneStep(api)

  return {
    snoozeReminder: (reminderId, days) =>
      write({
        module: 'snoozes',
        key: snoozeKey(reminderId),
        method: 'PUT',
        path: snoozePath(reminderId),
        body: { days },
        prepare: sendTimeZone,
      }),
    // With `undo`, a snooze that is still being saved is reported, not ignored.
    unsnoozeReminder: async (reminderId, { undo = false } = {}) => {
      if (undo && isPending(snoozeKey(reminderId))) {
        return failed('Not undone. This reminder is still being saved. You can unsnooze it from the Snoozed tab.')
      }
      return write({ module: 'snoozes', key: snoozeKey(reminderId), method: 'DELETE', path: snoozePath(reminderId) })
    },
  }
}

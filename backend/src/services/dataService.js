// Data management: loading sample records, erasing everything, and the one-time import of the
// frontend's saved data. Each action runs in a single transaction, so it happens completely or not
// at all. None of them is recorded in the activity history.
import { randomUUID } from 'node:crypto';
import { COLLECTIONS } from '../data/collections.js';
import { dateInZone } from '../utils/dates.js';
import { HttpError } from '../utils/httpError.js';
import { prepareActivity, remapReminderId, selectSnoozes } from '../utils/importData.js';
import { COLLECTION_FOR_KIND } from '../utils/reminders.js';
import { buildSampleData } from '../utils/sampleData.js';
import { requireActiveUser } from './session.js';

const RECORD_COLLECTIONS = Object.values(COLLECTION_FOR_KIND);

const notEmpty = () =>
  new HttpError(
    409,
    'DATA_NOT_EMPTY',
    'This is only possible while the account has no records. Reset the data first',
  );

async function requireNoRecords(repos, ownerId) {
  for (const name of RECORD_COLLECTIONS) {
    if ((await repos[name].count(ownerId)) > 0) throw notEmpty();
  }
}

// The fields to store for one imported record. Its old ID is left behind.
function toRecordData(kind, { id: _oldId, ...fields }) {
  if (kind === 'bill') return { ...fields, paidAt: fields.paidAt ?? null, generatedFromId: null };
  if (kind === 'task') return { ...fields, completedAt: fields.completedAt ?? null };
  return fields;
}

export function createDataService({ store, authService, clock = () => new Date() }) {
  const todayFor = (user) => dateInZone(clock(), user.timeZone);

  // Every change runs in one transaction that first confirms the session is still valid.
  const change = (session, work) =>
    store.transaction(async (repos) => {
      const user = await requireActiveUser(repos.users, session);
      return work({ repos, user, ownerId: user.id, today: todayFor(user) });
    });

  return {
    // Fills an account that has no records with the frontend's sample data.
    loadSample: (session) =>
      change(session, async ({ repos, ownerId, today }) => {
        await requireNoRecords(repos, ownerId);
        const created = {};
        for (const [name, items] of Object.entries(buildSampleData(today))) {
          for (const item of items) await repos[name].create(ownerId, item);
          created[name] = items.length;
        }
        return { created };
      }),

    // Erases everything the user owns. The account, the login and the record of a past import stay.
    async reset(session, { password }) {
      // Checking the password is slow, so it happens before the transaction rather than inside it.
      // A password change in between ends the session, which the transaction then refuses.
      await authService.verifyPassword(session, password);
      return change(session, async ({ repos, ownerId }) => {
        const deleted = {};
        for (const name of COLLECTIONS) deleted[name] = await repos[name].deleteMany(ownerId);
        return { deleted };
      });
    },

    // `data` has already been checked in full. One successful import is allowed per account.
    importData: (session, data) =>
      change(session, async ({ repos, user, ownerId, today }) => {
        if (user.dataImportedAt) {
          throw new HttpError(
            409,
            'DATA_ALREADY_IMPORTED',
            'Data has already been imported into this account',
          );
        }
        await requireNoRecords(repos, ownerId);

        const imported = {};
        const ids = {};
        // Records are created in their original order, which is the order lists rely on.
        for (const [kind, name] of Object.entries(COLLECTION_FOR_KIND)) {
          ids[kind] = new Map();
          for (const record of data[name]) {
            const saved = await repos[name].create(ownerId, toRecordData(kind, record));
            ids[kind].set(record.id, saved.id);
          }
          imported[name] = data[name].length;
        }

        // History and snoozes left over from earlier records would mix with the imported ones.
        await repos.activity.deleteMany(ownerId);
        await repos.snoozes.deleteMany(ownerId);

        const activity = prepareActivity(data.activity, ids, randomUUID);
        for (const entry of activity) await repos.activity.create(ownerId, entry);

        const { kept, skipped } = selectSnoozes(data.snoozes, data, today);
        for (const [reminderId, until] of kept) {
          await repos.snoozes.create(ownerId, {
            reminderId: remapReminderId(reminderId, ids),
            until,
          });
        }

        await repos.users.update(ownerId, { dataImportedAt: clock().toISOString() });
        return {
          imported: { ...imported, activity: activity.length, snoozes: kept.length },
          skipped: { snoozes: skipped },
        };
      }),
  };
}

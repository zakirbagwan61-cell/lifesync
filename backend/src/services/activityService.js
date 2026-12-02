// The activity history: what the user changed, newest first, limited to the latest entries.
// Other services call record() whenever they change something.
import { requireActiveUser } from './session.js';

export const MAX_ACTIVITY = 200;
export const ACTIVITY_TYPES = ['bill', 'document', 'subscription', 'task', 'appointment'];
export const ACTIVITY_ACTIONS = [
  'added',
  'updated',
  'deleted',
  'paid',
  'completed',
  'reopened',
  'renewed',
];

const toEntry = ({ id, type, action, title, itemId, timestamp }) => ({
  id,
  type,
  action,
  title,
  itemId,
  timestamp,
});

export function createActivityService({ store, clock = () => new Date() }) {
  return {
    // Pass `repos` when already inside a transaction, so the change and its history entry are saved
    // together or not at all. Without it, record() opens its own transaction.
    async record(ownerId, { type, action, title, itemId }, repos) {
      if (!ACTIVITY_TYPES.includes(type)) throw new TypeError('Unknown activity type.');
      if (!ACTIVITY_ACTIONS.includes(action)) throw new TypeError('Unknown activity action.');
      if (typeof title !== 'string' || title === '') throw new TypeError('A title is required.');

      const write = async ({ activity }) => {
        await activity.create(ownerId, {
          type,
          action,
          title,
          itemId,
          timestamp: clock().toISOString(),
        });
        const entries = await activity.list(ownerId); // oldest first
        for (const old of entries.slice(0, Math.max(0, entries.length - MAX_ACTIVITY))) {
          await activity.delete(ownerId, old.id);
        }
      };
      await (repos ? write(repos) : store.transaction(write));
    },

    async list(ownerId, { type } = {}) {
      const entries = await store.repos.activity.list(ownerId, type ? { type } : {});
      return entries.reverse().map(toEntry);
    },

    // Returns how many entries were removed.
    clear: (ownerId) => store.repos.activity.deleteMany(ownerId),

    // The same, for a request: it first confirms the session is still valid, so a logout or account
    // deletion that happens during the request cannot clear anything.
    clearHistory: (session) =>
      store.transaction(async (repos) => {
        const user = await requireActiveUser(repos.users, session);
        return repos.activity.deleteMany(user.id);
      }),
  };
}

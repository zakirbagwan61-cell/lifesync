// How many records of each kind one user may keep.
import { HttpError } from './httpError.js';

// Each is at least as large as the biggest import and the sample data, which skip this check
// because they only go into an account with no records.
export const DEFAULT_RECORD_LIMITS = {
  bills: 2000,
  documents: 1000,
  subscriptions: 1000,
  tasks: 1000,
  appointments: 1000,
};

const defaultMessage = (most, collection) =>
  `You can keep at most ${most} ${collection}. Delete some to add more`;

export function createRecordLimits(overrides = {}) {
  const limits = { ...DEFAULT_RECORD_LIMITS, ...overrides };

  return {
    // Call inside the transaction that creates the record, so that two requests arriving together
    // cannot both take the last place.
    async ensureRoom(repos, ownerId, collection, message = defaultMessage) {
      const limit = limits[collection];
      if ((await repos[collection].count(ownerId)) < limit) return;
      throw new HttpError(
        409,
        'RECORD_LIMIT_REACHED',
        message(limit.toLocaleString('en-IN'), collection),
      );
    },
  };
}

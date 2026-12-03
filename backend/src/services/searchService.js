// Search across all of the user's records. It only reads.
import { COLLECTION_FOR_KIND } from '../utils/reminders.js';
import { search } from '../utils/search.js';

export function createSearchService({ store }) {
  // Every record that can be searched, all limited to this user.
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
    // Matching happens here, not in storage, so that it behaves the same for every kind of store.
    async search(user, options) {
      return search(await loadRecords(user.id), options);
    },
  };
}

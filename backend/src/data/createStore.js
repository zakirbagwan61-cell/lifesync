// Chooses the data store. Phase 13 adds the MongoDB store here; nothing else needs to know.
import { ConfigError } from '../config/env.js';
import { createMemoryStore } from './memory/memoryStore.js';

export function createStore({ dataStore }) {
  if (dataStore === 'memory') return createMemoryStore();
  throw new ConfigError(
    'DATA_STORE=mongo is not available yet: MongoDB support arrives in Phase 13. Use DATA_STORE=memory.',
  );
}

// The API guide (API.md) must list every route of the API, and no route that does not exist.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { MOUNT_COUNT, countMountedRouters, declaredRoutes } from '../test-support/routeList.js';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/data/memory/memoryStore.js';

const guide = await readFile(new URL('../API.md', import.meta.url), 'utf8');

// A route is documented by a table row that starts with it: | `GET /api/bills` | ...
const documented = [...guide.matchAll(/^\| `((?:GET|POST|PUT|PATCH|DELETE) \/api[^`]*)` \|/gm)].map(
  (match) => match[1],
);

describe('the API guide', () => {
  test('is checked against every router of the app', () => {
    const app = createApp({ store: createMemoryStore(), jwtSecret: randomBytes(32).toString('hex') });

    assert.equal(countMountedRouters(app), MOUNT_COUNT);
  });

  test('has a row for every registered route', () => {
    assert.deepEqual(
      declaredRoutes().filter((route) => !documented.includes(route)),
      [],
    );
  });

  test('lists no route that does not exist, and none twice', () => {
    assert.deepEqual([...documented].sort(), declaredRoutes().sort());
  });
});

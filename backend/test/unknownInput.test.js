// Every route refuses query and body fields it does not use.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { startBillApp } from '../test-support/billTestApp.js';

// Each route once. The ids point to nothing: input is checked before anything is looked up.
const ROUTES = [
  ['GET', '/auth/me'],
  ['POST', '/auth/logout'],
  ['PATCH', '/auth/me'],
  ['PUT', '/auth/password'],
  ['DELETE', '/auth/me'],
  ['POST', '/data/sample'],
  ['POST', '/data/reset'],
  ['POST', '/data/import'],
  ['GET', '/bills'],
  ['POST', '/bills'],
  ['GET', '/bills/history'],
  ['GET', '/bills/x'],
  ['PATCH', '/bills/x'],
  ['DELETE', '/bills/x'],
  ['PATCH', '/bills/x/pay'],
  ['PATCH', '/bills/x/reopen'],
  ['GET', '/documents'],
  ['POST', '/documents'],
  ['GET', '/documents/x'],
  ['PATCH', '/documents/x'],
  ['DELETE', '/documents/x'],
  ['GET', '/subscriptions'],
  ['POST', '/subscriptions'],
  ['GET', '/subscriptions/summary'],
  ['GET', '/subscriptions/x'],
  ['PATCH', '/subscriptions/x'],
  ['DELETE', '/subscriptions/x'],
  ['PATCH', '/subscriptions/x/renew'],
  ['GET', '/tasks'],
  ['POST', '/tasks'],
  ['GET', '/tasks/x'],
  ['PATCH', '/tasks/x'],
  ['DELETE', '/tasks/x'],
  ['PATCH', '/tasks/x/complete'],
  ['PATCH', '/tasks/x/reopen'],
  ['GET', '/appointments'],
  ['POST', '/appointments'],
  ['GET', '/appointments/x'],
  ['PATCH', '/appointments/x'],
  ['DELETE', '/appointments/x'],
  ['PATCH', '/appointments/x/complete'],
  ['PATCH', '/appointments/x/reopen'],
  ['GET', '/activity'],
  ['DELETE', '/activity'],
  ['GET', '/reminders'],
  ['GET', '/reminders/attention'],
  ['GET', '/reminders/snoozes'],
  ['PUT', '/reminders/snoozes/bill-x'],
  ['DELETE', '/reminders/snoozes/bill-x'],
  ['GET', '/dashboard'],
  ['GET', '/dashboard/insights'],
  ['GET', '/dashboard/charts'],
  ['GET', '/calendar?from=2026-12-01&to=2026-12-31'],
  ['GET', '/search?q=rent'],
];

const withJunk = (path) => `${path}${path.includes('?') ? '&' : '?'}junk=1`;

describe('unknown input', () => {
  test('an unknown query field is refused on every route', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();

    for (const [method, path] of ROUTES) {
      // fetch cannot send a body with GET; the other methods get an empty one.
      const res = await asha.as(method, withJunk(path), method === 'GET' ? undefined : {});
      assert.equal(res.status, 400, `${method} ${path}: ${res.text}`);
      assert.equal(res.error.fields.junk, 'Unknown field', `${method} ${path}`);
    }
    assert.equal((await asha.as('GET', '/auth/me')).status, 200, 'logout must not have happened');
  });

  test('an unknown body field is refused on every route that can receive one', async (t) => {
    const { signUp } = await startBillApp(t);
    const asha = await signUp();
    await asha.add();

    // Reset, password change and account deletion share a limit of five failures, so they are
    // covered by this one list and nothing else here uses it.
    for (const [method, path] of ROUTES.filter(([method]) => method !== 'GET')) {
      const res = await asha.as(method, path, { junk: 1 });
      assert.equal(res.status, 400, `${method} ${path}: ${res.text}`);
      assert.equal(res.error.fields.junk, 'Unknown field', `${method} ${path}`);
    }
    assert.equal((await asha.bills()).length, 1, 'nothing may have been deleted');
  });
});

// Expiry status and time zones.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addDays } from '../src/utils/dates.js';
import { DOCUMENT_ALERT_DAYS, describeExpiry } from '../src/utils/documentExpiry.js';
import { startDocumentApp } from '../test-support/documentTestApp.js';

const TODAY = '2026-12-01';

describe('describeExpiry', () => {
  test('uses the same 60-day window as the frontend', () => {
    assert.equal(DOCUMENT_ALERT_DAYS, 60);
  });

  test('has no status for a document that never expires', () => {
    for (const none of ['', null, undefined]) {
      assert.deepEqual(describeExpiry(none, TODAY), {
        expiryStatus: null,
        daysUntilExpiry: null,
      });
    }
  });

  test('follows the boundaries exactly', () => {
    const at = (days) => describeExpiry(addDays(TODAY, days), TODAY);
    const expected = [
      [-400, 'expired'],
      [-1, 'expired'],
      [0, 'expiring'], // expires today
      [1, 'expiring'],
      [59, 'expiring'],
      [60, 'expiring'], // the last day inside the window
      [61, 'valid'],
      [400, 'valid'],
    ];

    for (const [days, status] of expected) {
      assert.deepEqual(at(days), { expiryStatus: status, daysUntilExpiry: days }, `${days} days`);
    }
  });

  test('counts across month, year and leap-day boundaries', () => {
    assert.equal(describeExpiry('2027-01-30', '2026-12-01').daysUntilExpiry, 60);
    assert.equal(describeExpiry('2028-03-01', '2028-02-28').daysUntilExpiry, 2);
    assert.equal(describeExpiry('2026-03-09', '2026-03-08').daysUntilExpiry, 1); // a daylight saving date
  });
});

describe('expiry over HTTP', () => {
  test('is calculated for the day of the request, not stored', async (t) => {
    const { signUp, time } = await startDocumentApp(t);
    const asha = await signUp();
    const document = await asha.addDocument({ expiryDate: '2027-01-30' });
    assert.equal(document.expiryStatus, 'expiring');
    assert.equal(document.daysUntilExpiry, 60);

    // The next day in India, with the login token still valid.
    time.now = Date.parse('2026-12-02T05:00:00Z');
    const later = (await asha.as('GET', `/documents/${document.id}`)).data.document;

    assert.equal(later.daysUntilExpiry, 59);
    assert.equal(later.expiryStatus, 'expiring');
  });

  test('uses each user’s own calendar date', async (t) => {
    const { signUp, time } = await startDocumentApp(t);
    // 20:00 UTC: already 2 December in India, still 1 December in New York.
    time.now = Date.parse('2026-12-01T20:00:00Z');
    const india = await signUp('Chitra');
    const york = await signUp('Dev');
    await york.as('PATCH', '/auth/me', { timeZone: 'America/New_York' });

    const inIndia = await india.addDocument({ expiryDate: '2026-12-01' });
    const inYork = await york.addDocument({ expiryDate: '2026-12-01' });

    assert.deepEqual([inIndia.expiryStatus, inIndia.daysUntilExpiry], ['expired', -1]);
    assert.deepEqual([inYork.expiryStatus, inYork.daysUntilExpiry], ['expiring', 0]);
  });

  test('follows a change of time zone, and every list and read agrees', async (t) => {
    const { signUp, time } = await startDocumentApp(t);
    time.now = Date.parse('2026-12-01T20:00:00Z');
    const asha = await signUp();
    const document = await asha.addDocument({ expiryDate: '2026-12-01' });
    assert.equal(document.expiryStatus, 'expired');

    await asha.as('PATCH', '/auth/me', { timeZone: 'America/New_York' });
    const [listed] = await asha.documents();
    const read = (await asha.as('GET', `/documents/${document.id}`)).data.document;

    assert.equal(listed.expiryStatus, 'expiring');
    assert.deepEqual(read, listed);
  });

  test('is recalculated after the expiry date is edited', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();
    const document = await asha.addDocument({ expiryDate: '2030-01-01' });

    const res = await asha.as('PATCH', `/documents/${document.id}`, { expiryDate: '2026-11-30' });

    assert.deepEqual(
      [res.data.document.expiryStatus, res.data.document.daysUntilExpiry],
      ['expired', -1],
    );
  });
});

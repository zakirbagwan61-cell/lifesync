// The pure search and masking rules, without the API.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { maskNumber } from '../src/utils/privacy.js';
import {
  buildSearchItems,
  filterSearchItems,
  search,
  sortSearchItems,
} from '../src/utils/search.js';

const records = {
  bills: [
    { id: 'b1', title: 'Electricity bill', category: 'Electricity', amount: 1850.5, dueDate: '2026-12-01', status: 'pending' },
  ],
  documents: [
    { id: 'd1', type: 'Passport', holder: 'Asha', number: 'P1234567', notes: 'renew early', expiryDate: '' },
  ],
  subscriptions: [{ id: 's1', name: 'Netflix', cost: 649, cycle: 'Monthly', nextRenewal: '2026-12-05' }],
  tasks: [{ id: 't1', title: 'Buy groceries', priority: 'High', deadline: '2026-11-24', completed: true }],
  appointments: [
    { id: 'a1', title: 'Dentist', time: '10:30', location: 'Smile Clinic', date: '2026-11-30', completed: false },
  ],
};

const items = buildSearchItems(records);
const found = (q) => filterSearchItems(items, q).map((item) => item.result.sourceId);

describe('maskNumber', () => {
  test('keeps at most the last 4 characters and at most 6 dots', () => {
    assert.equal(maskNumber('ABCDE1234F'), '••••••234F');
    assert.equal(maskNumber('P1234567'), '••••4567');
    assert.equal(maskNumber('1234 5678 9012 3456'), '••••••3456');
    assert.equal(maskNumber('12345'), '•2345');
  });

  test('hides short values completely and ignores surrounding spaces', () => {
    assert.equal(maskNumber('1234'), '••••');
    assert.equal(maskNumber('7'), '•');
    assert.equal(maskNumber('  P1234567  '), '••••4567');
    for (const empty of ['', '   ', undefined, null]) assert.equal(maskNumber(empty), '');
  });
});

describe('buildSearchItems', () => {
  test('makes one item per record with an explicit set of fields', () => {
    assert.deepEqual(
      items.map((item) => item.result.id),
      ['bill-b1', 'document-d1', 'subscription-s1', 'task-t1', 'appointment-a1'],
    );
    for (const { result } of items) {
      assert.deepEqual(
        Object.keys(result),
        ['id', 'kind', 'sourceId', 'title', 'date', 'completed', 'meta'],
      );
    }
    assert.deepEqual(items[1].result.meta, { maskedNumber: '••••4567' });
  });

  test('keeps the document number and notes out of the result', () => {
    const shown = JSON.stringify(items.map((item) => item.result));
    assert.ok(!shown.includes('P1234567'));
    assert.ok(!shown.includes('renew early'));
  });
});

describe('filterSearchItems', () => {
  test('searches every listed field of each kind', () => {
    const cases = {
      'electricity bill': 'b1',
      '1850.5': 'b1',
      passport: 'd1',
      asha: 'd1',
      3456: 'd1',
      'renew early': 'd1',
      netflix: 's1',
      monthly: 's1',
      649: 's1',
      groceries: 't1',
      high: 't1',
      dentist: 'a1',
      'smile clinic': 'a1',
    };
    for (const [query, id] of Object.entries(cases)) assert.deepEqual(found(query), [id], query);
  });

  test('ignores case and surrounding spaces, and matches nothing for an empty query', () => {
    assert.deepEqual(found('  NETFLIX '), ['s1']);
    for (const empty of ['', '   ', undefined]) assert.deepEqual(found(empty), []);
  });

  test('does not search dates, times or ids', () => {
    for (const query of ['2026', '10:30', 'b1']) assert.deepEqual(found(query), [], query);
  });

  test('treats the query as plain text, not a pattern', () => {
    for (const query of ['.*', '(', '[a-z]', '$', 'net.lix']) assert.deepEqual(found(query), [], query);
  });
});

describe('sortSearchItems', () => {
  const item = (id, title, date) => ({ result: { id, title, date } });
  const order = (list, sort) => sortSearchItems(list, 'bill', sort).map((i) => i.result.id);

  test('ranks a title that starts with the query, then contains it, then the rest', () => {
    const list = [
      item('other', 'Other', '2026-01-01'),
      item('contains', 'My bill', '2026-01-02'),
      item('starts', 'Bill payment', '2026-03-01'),
    ];
    assert.deepEqual(order(list), ['starts', 'contains', 'other']);
    assert.deepEqual(order(list, 'date'), ['other', 'contains', 'starts']);
  });

  test('breaks ties by date with undated last, keeps order after that, and copies the list', () => {
    const list = [
      item('none', 'Bill', ''),
      item('late', 'Bill', '2026-05-01'),
      item('early-1', 'Bill', '2026-02-01'),
      item('early-2', 'Bill', '2026-02-01'),
    ];
    for (const sort of ['relevance', 'date']) {
      assert.deepEqual(order(list, sort), ['early-1', 'early-2', 'late', 'none']);
    }
    assert.equal(list[0].result.id, 'none');
  });
});

describe('search', () => {
  test('counts every kind, while type and limit narrow the results', () => {
    const answer = search(records, { q: 'i', type: 'bill', sort: 'relevance', limit: 1 });

    assert.equal(answer.total, 1);
    assert.equal(answer.results.length, 1);
    assert.deepEqual(answer.counts, { bill: 1, document: 0, subscription: 1, task: 1, appointment: 1 });
  });

  test('applies the limit after sorting and reports the full total', () => {
    const answer = search(records, { q: 'i', sort: 'date', limit: 2 });

    assert.deepEqual(answer.results.map((r) => r.sourceId), ['t1', 'a1']);
    assert.equal(answer.total, 4);
  });
});

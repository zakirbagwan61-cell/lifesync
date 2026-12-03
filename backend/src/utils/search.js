// Search over the user's records, as the frontend's search does it. This file only matches and
// orders; it never touches storage.
//
// Each item has `text`, all the words that are searched, and `result`, the only part that may leave
// the server. A document's number and notes are searched but are never part of a result.
import { maskNumber } from './privacy.js';
import { REMINDER_KINDS } from './reminders.js';

export const SEARCH_KINDS = REMINDER_KINDS;
export const SEARCH_SORTS = ['relevance', 'date'];

// One item per record, in a fixed order (bills, documents, subscriptions, tasks, appointments; each
// in creation order). `date` is "" for a document that never expires.
export function buildSearchItems({
  bills = [],
  documents = [],
  subscriptions = [],
  tasks = [],
  appointments = [],
}) {
  const make = (kind, record, searched, { title, date, completed, meta }) => ({
    text: searched.join(' ').toLowerCase(),
    result: { id: `${kind}-${record.id}`, kind, sourceId: record.id, title, date, completed, meta },
  });

  return [
    ...bills.map((b) =>
      make('bill', b, [b.title, b.category, b.amount], {
        title: b.title,
        date: b.dueDate,
        completed: b.status === 'paid',
        meta: { category: b.category, amount: b.amount },
      }),
    ),
    ...documents.map((d) =>
      make('document', d, [d.type, d.holder, d.number, d.notes], {
        title: `${d.type} (${d.holder})`,
        date: d.expiryDate,
        completed: false,
        meta: { maskedNumber: maskNumber(d.number) },
      }),
    ),
    ...subscriptions.map((s) =>
      make('subscription', s, [s.name, s.cycle, s.cost], {
        title: s.name,
        date: s.nextRenewal,
        completed: false,
        meta: { cost: s.cost, cycle: s.cycle },
      }),
    ),
    ...tasks.map((t) =>
      make('task', t, [t.title, t.priority], {
        title: t.title,
        date: t.deadline,
        completed: t.completed,
        meta: { priority: t.priority },
      }),
    ),
    ...appointments.map((a) =>
      make('appointment', a, [a.title, a.location], {
        title: a.title,
        date: a.date,
        completed: a.completed,
        meta: { time: a.time, location: a.location },
      }),
    ),
  ];
}

const normalize = (query) => String(query ?? '').trim().toLowerCase();

// Items whose text contains the query, ignoring case. The query is plain text, never a pattern.
// An empty query matches nothing.
export function filterSearchItems(items, query) {
  const q = normalize(query);
  return q ? items.filter((item) => item.text.includes(q)) : [];
}

// Earliest date first; items without a date go last.
const byDate = (a, b) => (a.result.date || '9999').localeCompare(b.result.date || '9999');

// "date": earliest first. "relevance": a title that starts with the query, then a title that
// contains it, then matches found only in other fields; ties go by date. Sorting is stable, so
// items that are still tied keep their order. The input is not changed.
export function sortSearchItems(items, query, sort = 'relevance') {
  const q = normalize(query);
  const score = ({ result }) => {
    const title = result.title.toLowerCase();
    if (title.startsWith(q)) return 0;
    if (title.includes(q)) return 1;
    return 2;
  };
  const compare = sort === 'date' ? byDate : (a, b) => score(a) - score(b) || byDate(a, b);
  return [...items].sort(compare);
}

// The answer to one search. `counts` covers every kind whatever `type` is, so a client can label a
// type filter. `total` is the number of matches of the chosen type before `limit` is applied.
export function search(records, { q, type, sort, limit }) {
  const matches = filterSearchItems(buildSearchItems(records), q);
  const counts = Object.fromEntries(
    SEARCH_KINDS.map((kind) => [kind, matches.filter((m) => m.result.kind === kind).length]),
  );
  const chosen = type ? matches.filter((m) => m.result.kind === type) : matches;
  return {
    results: sortSearchItems(chosen, q, sort)
      .slice(0, limit)
      .map((item) => item.result),
    total: chosen.length,
    counts,
  };
}

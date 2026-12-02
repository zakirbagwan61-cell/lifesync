// Creating, reading, changing and protecting documents over HTTP.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  SECRET_NOTES,
  SECRET_NUMBER,
  sampleDocument,
  startDocumentApp,
} from '../test-support/documentTestApp.js';

const PUBLIC_FIELDS = [
  'createdAt',
  'daysUntilExpiry',
  'expiryDate',
  'expiryStatus',
  'holder',
  'id',
  'issueDate',
  'notes',
  'number',
  'type',
  'updatedAt',
];

const routes = (id) => [
  ['GET', '/documents'],
  ['POST', '/documents'],
  ['GET', `/documents/${id}`],
  ['PATCH', `/documents/${id}`],
  ['DELETE', `/documents/${id}`],
];

describe('POST /api/documents', () => {
  test('creates a document and returns only public fields', async (t) => {
    const { signUp, store } = await startDocumentApp(t);
    const asha = await signUp();

    const res = await asha.as(
      'POST',
      '/documents',
      sampleDocument({ holder: '  Asha Kumar ', number: ' ABCDE1234F ' }),
    );

    assert.equal(res.status, 201);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { document } = res.data;
    assert.deepEqual(Object.keys(document).sort(), PUBLIC_FIELDS);
    assert.equal(document.holder, 'Asha Kumar');
    assert.equal(document.number, 'ABCDE1234F'); // the owner gets the full number
    assert.equal(document.expiryStatus, 'valid');
    const stored = await store.repos.documents.findById(asha.user.id, document.id);
    assert.equal(stored.userId, asha.user.id);
  });

  test('needs only a type, holder and number, and fills in the rest', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();

    const res = await asha.as('POST', '/documents', {
      type: 'Aadhaar',
      holder: 'Asha',
      number: 'XXXX XXXX 1234',
    });

    assert.equal(res.status, 201);
    assert.deepEqual(
      { ...res.data.document, id: 0, createdAt: 0, updatedAt: 0 },
      {
        id: 0,
        type: 'Aadhaar',
        holder: 'Asha',
        number: 'XXXX XXXX 1234',
        issueDate: '',
        expiryDate: '',
        notes: '',
        expiryStatus: null,
        daysUntilExpiry: null,
        createdAt: 0,
        updatedAt: 0,
      },
    );
  });

  test('accepts every type, the length limits and the date limits', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();

    for (const type of ['Aadhaar', 'PAN', 'Passport', 'Driving Licence', 'Insurance', 'Other']) {
      assert.equal((await asha.addDocument({ type })).type, type);
    }
    const long = await asha.addDocument({
      holder: 'h'.repeat(60),
      number: 'n'.repeat(40),
      notes: 'x'.repeat(500),
    });
    assert.equal(long.notes.length, 500);
    const edges = await asha.addDocument({ issueDate: '1900-01-01', expiryDate: '2100-12-31' });
    assert.equal(edges.expiryDate, '2100-12-31');
    // Any text is allowed as a number: the frontend does not check formats either.
    assert.equal((await asha.addDocument({ number: 'not a real format !' })).type, 'PAN');
  });

  test('allows an expiry on the issue date, and either date alone', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();

    await asha.addDocument({ issueDate: '2026-05-10', expiryDate: '2026-05-10' });
    await asha.addDocument({ issueDate: '', expiryDate: '2030-01-01' });
    await asha.addDocument({ issueDate: '2020-01-01', expiryDate: '' });
    // A past expiry is still a valid record.
    await asha.addDocument({ issueDate: '2015-01-01', expiryDate: '2020-01-01' });

    assert.equal((await asha.documents()).length, 4);
  });

  test('reports every missing field', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();

    const res = await asha.as('POST', '/documents', {});

    assert.equal(res.status, 400);
    assert.deepEqual(res.error.fields, {
      type: 'Document type is required',
      holder: 'Holder name is required',
      number: 'Document number is required',
    });
  });

  test('rejects each invalid value and saves nothing', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();
    const cases = [
      ['type', 'Library card', /must be one of/],
      ['type', '', /must be one of/],
      ['holder', '   ', /required/],
      ['holder', 'h'.repeat(61), /longer than 60/],
      ['number', '', /required/],
      ['number', 'n'.repeat(41), /longer than 40/],
      ['number', 12345, /must be text/],
      ['issueDate', '2026-02-30', /valid date/],
      ['issueDate', '1899-12-31', /between 1900 and 2100/],
      ['expiryDate', '10/12/2030', /valid date/],
      ['expiryDate', '2101-01-01', /between 1900 and 2100/],
      ['notes', 'x'.repeat(501), /longer than 500/],
      ['notes', 5, /must be text/],
    ];

    for (const [field, value, message] of cases) {
      const res = await asha.as('POST', '/documents', sampleDocument({ [field]: value }));
      assert.equal(res.status, 400, `${field}: ${value}`);
      assert.match(res.error.fields[field], message);
    }
    assert.deepEqual(await asha.documents(), []);
  });

  test('rejects an expiry before the issue date', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();

    const res = await asha.as(
      'POST',
      '/documents',
      sampleDocument({ issueDate: '2026-05-10', expiryDate: '2026-05-09' }),
    );

    assert.equal(res.status, 400);
    assert.deepEqual(res.error.fields, {
      expiryDate: 'Expiry date cannot be earlier than the issue date',
    });
    assert.deepEqual(await asha.documents(), []);
  });

  test('refuses fields that only the server may set', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();
    const forbidden = {
      id: 'chosen',
      userId: 'someone',
      createdAt: '1999',
      expiryStatus: 'valid',
      daysUntilExpiry: 5,
      scanUrl: 'http://example.test/scan',
    };

    const res = await asha.as('POST', '/documents', sampleDocument(forbidden));

    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.error.fields).sort(), Object.keys(forbidden).sort());
    assert.deepEqual(await asha.documents(), []);
  });
});

describe('reading documents', () => {
  test('lists the soonest expiry first, with documents that never expire last', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();
    await asha.addDocument({ holder: 'never one', expiryDate: '' });
    await asha.addDocument({ holder: 'later', expiryDate: '2030-01-01' });
    await asha.addDocument({ holder: 'expired', issueDate: '2010-01-01', expiryDate: '2020-01-01' });
    await asha.addDocument({ holder: 'tie one', expiryDate: '2027-06-01' });
    await asha.addDocument({ holder: 'never two', expiryDate: '' });
    await asha.addDocument({ holder: 'tie two', expiryDate: '2027-06-01' });
    await asha.addDocument({ holder: 'last date', expiryDate: '2100-12-31' });

    assert.deepEqual(
      (await asha.documents()).map((d) => d.holder),
      ['expired', 'tie one', 'tie two', 'later', 'last date', 'never one', 'never two'],
    );
  });

  test('filters by type', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();
    await asha.addDocument({ type: 'PAN', holder: 'a' });
    await asha.addDocument({ type: 'Passport', holder: 'b' });
    await asha.addDocument({ type: 'PAN', holder: 'c' });
    const holders = async (query) => (await asha.documents(query)).map((d) => d.holder);

    assert.deepEqual(await holders('?type=PAN'), ['a', 'c']);
    assert.deepEqual(await holders('?type=Passport'), ['b']);
    assert.deepEqual(await holders('?type=Driving%20Licence'), []);
    assert.deepEqual(await holders(''), ['a', 'b', 'c']);
  });

  test('rejects unknown and repeated query values', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();

    for (const query of ['?type=All', '?type=Visa', '?userId=someone', '?type=PAN&type=Other']) {
      assert.equal((await asha.as('GET', `/documents${query}`)).status, 400, query);
    }
  });

  test('reads one document', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();
    const document = await asha.addDocument();

    const res = await asha.as('GET', `/documents/${document.id}`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.data.document, document);
  });
});

describe('PATCH and DELETE /api/documents/:id', () => {
  test('changes only the fields sent', async (t) => {
    const { signUp, time } = await startDocumentApp(t);
    const asha = await signUp();
    const document = await asha.addDocument();
    time.now += 1000;

    const res = await asha.as('PATCH', `/documents/${document.id}`, { holder: ' New Name ' });

    assert.equal(res.status, 200);
    assert.deepEqual(
      { ...res.data.document, updatedAt: document.updatedAt },
      { ...document, holder: 'New Name' },
    );
  });

  test('clears dates and notes with an empty value', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();
    const document = await asha.addDocument();

    const res = await asha.as('PATCH', `/documents/${document.id}`, {
      expiryDate: '',
      notes: '',
    });

    assert.equal(res.data.document.expiryDate, '');
    assert.equal(res.data.document.notes, '');
    assert.equal(res.data.document.expiryStatus, null);
    assert.equal(res.data.document.daysUntilExpiry, null);
    assert.equal(res.data.document.issueDate, '2020-01-10');
  });

  test('checks the dates as they will be after the change', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();
    const document = await asha.addDocument({ issueDate: '2020-01-10', expiryDate: '2030-01-10' });
    const patch = (body) => asha.as('PATCH', `/documents/${document.id}`, body);

    // Only one date is sent, but it clashes with the stored one.
    const lateIssue = await patch({ issueDate: '2031-01-01' });
    const earlyExpiry = await patch({ expiryDate: '2019-12-31' });

    for (const res of [lateIssue, earlyExpiry]) {
      assert.equal(res.status, 400);
      assert.equal(
        res.error.fields.expiryDate,
        'Expiry date cannot be earlier than the issue date',
      );
    }
    assert.deepEqual((await asha.as('GET', `/documents/${document.id}`)).data.document, document);
    // Moving both together, or removing the clashing date, is fine.
    assert.equal((await patch({ issueDate: '2031-01-01', expiryDate: '2040-01-01' })).status, 200);
    assert.equal((await patch({ expiryDate: '' })).status, 200);
    assert.equal((await patch({ issueDate: '2050-01-01' })).status, 200);
  });

  test('rejects empty, invalid and protected changes', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();
    const document = await asha.addDocument();
    const patch = (body) => asha.as('PATCH', `/documents/${document.id}`, body);

    assert.equal((await patch({})).error.fields.body, 'Send at least one field to change');
    for (const body of [
      { type: 'Visa' },
      { holder: '' },
      { number: '' },
      { issueDate: '2026-13-01' },
      { notes: 'x'.repeat(501) },
      { userId: 'someone' },
      { id: 'other' },
      { expiryStatus: 'valid' },
    ]) {
      assert.equal((await patch(body)).status, 400, JSON.stringify(body));
    }
    assert.deepEqual((await asha.as('GET', `/documents/${document.id}`)).data.document, document);
  });

  test('deletes one document only', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();
    const gone = await asha.addDocument({ holder: 'go' });
    await asha.addDocument({ holder: 'stay' });

    const res = await asha.as('DELETE', `/documents/${gone.id}`);

    assert.equal(res.status, 200);
    assert.equal(res.data.deletedDocumentId, gone.id);
    assert.equal((await asha.as('GET', `/documents/${gone.id}`)).status, 404);
    assert.equal((await asha.as('DELETE', `/documents/${gone.id}`)).status, 404);
    assert.deepEqual(
      (await asha.documents()).map((d) => d.holder),
      ['stay'],
    );
  });

  test('answers 404 for an unknown id and 400 for an oversized one', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();

    for (const [method, path] of routes('missing').slice(2)) {
      const res = await asha.as(method, path, method === 'PATCH' ? { holder: 'x' } : undefined);
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.equal(res.error.code, 'DOCUMENT_NOT_FOUND');
    }
    assert.equal((await asha.as('GET', `/documents/${'x'.repeat(101)}`)).status, 400);
  });
});

describe('document security', () => {
  test('requires a valid login on every route', async (t) => {
    const { call, signUp, time } = await startDocumentApp(t);
    const asha = await signUp();
    const document = await asha.addDocument();
    const assertAllRejected = async (token) => {
      for (const [method, path] of routes(document.id)) {
        const res = await call(method, path, { token });
        assert.equal(res.status, 401, `${method} ${path}`);
        assert.equal(res.error.code, 'UNAUTHORIZED');
        assert.ok(!res.text.includes(SECRET_NUMBER));
      }
    };

    await assertAllRejected(undefined);
    await assertAllRejected(`${asha.token}x`);
    await asha.as('POST', '/auth/logout');
    await assertAllRejected(asha.token);
    time.now += 25 * 60 * 60 * 1000;
    await assertAllRejected(asha.token);
  });

  test('hides other users’ documents exactly like missing ones', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    const document = await asha.addDocument();

    for (const [method, path] of routes(document.id).slice(2)) {
      const body = method === 'PATCH' ? { holder: 'Hacked' } : undefined;
      const real = await ben.as(method, path, body);
      const fake = await ben.as(method, path.replace(document.id, 'missing'), body);
      assert.equal(real.status, 404, `${method} ${path}`);
      assert.equal(real.text, fake.text);
    }

    assert.deepEqual(await ben.documents(), []);
    assert.deepEqual(await ben.documents('?type=PAN'), []);
    assert.deepEqual(await asha.documents(), [document]);
    assert.deepEqual(await ben.history(), []);
  });

  test('removes a user’s documents with the account, and nobody else’s', async (t) => {
    const { signUp, store } = await startDocumentApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await asha.addDocument();
    await ben.addDocument();

    await asha.as('DELETE', '/auth/me', { password: asha.password });

    assert.equal(await store.repos.documents.count(asha.user.id), 0);
    assert.equal(await store.repos.documents.count(ben.user.id), 1);
  });

  // Simulates a logout or deletion that lands after authentication but before saving.
  const interruptions = {
    logout: (users, id) => users.update(id, { tokenVersion: 99 }),
    'account deletion': (users, id) => users.delete(id),
  };
  const changes = {
    create: () => ['POST', '/documents', sampleDocument()],
    update: (existing) => ['PATCH', `/documents/${existing.id}`, { holder: 'Changed' }],
    delete: (existing) => ['DELETE', `/documents/${existing.id}`],
  };
  for (const [event, interrupt] of Object.entries(interruptions)) {
    for (const [change, request] of Object.entries(changes)) {
      test(`saves nothing if a ${event} happens during ${change}`, async (t) => {
        const control = { interrupt: null };
        const { signUp, store } = await startDocumentApp(t, {
          wrapStore: (inner) => ({
            ...inner,
            transaction: async (work) => {
              await control.interrupt?.();
              return inner.transaction(work);
            },
          }),
        });
        const asha = await signUp();
        const existing = await asha.addDocument();
        const documents = await store.repos.documents.list(asha.user.id);
        const history = await asha.history();
        control.interrupt = () => interrupt(store.repos.users, asha.user.id);

        const res = await asha.as(...request(existing));

        assert.equal(res.status, 401);
        assert.deepEqual(await store.repos.documents.list(asha.user.id), documents);
        assert.deepEqual(await asha.history(), history);
      });
    }
  }
});

describe('document activity', () => {
  test('records each change once, named by type and holder', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();
    const document = await asha.addDocument({ type: 'PAN', holder: 'Asha' });

    await asha.as('PATCH', `/documents/${document.id}`, { type: 'Passport', holder: 'Asha K' });
    await asha.as('PATCH', `/documents/${document.id}`, { notes: 'renew soon' });
    await asha.as('DELETE', `/documents/${document.id}`);

    assert.deepEqual(
      (await asha.history()).map((e) => [e.type, e.action, e.title, e.itemId]),
      [
        ['document', 'added', 'PAN (Asha)', document.id],
        ['document', 'updated', 'Passport (Asha K)', document.id],
        ['document', 'updated', 'Passport (Asha K)', document.id],
        ['document', 'deleted', 'Passport (Asha K)', document.id],
      ],
    );
  });

  test('records nothing for reads or rejected requests', async (t) => {
    const { signUp } = await startDocumentApp(t);
    const asha = await signUp();
    const document = await asha.addDocument();

    await asha.documents();
    await asha.as('GET', `/documents/${document.id}`);
    await asha.as('PATCH', `/documents/${document.id}`, { holder: '' });
    await asha.as('PATCH', `/documents/${document.id}`, { issueDate: '2031-01-01' });
    await asha.as('POST', '/documents', sampleDocument({ type: 'Visa' }));

    assert.equal((await asha.history()).length, 1);
  });
});

describe('sensitive details', () => {
  test('never appear in activity, errors or logs', async (t) => {
    const control = { fail: false };
    const { signUp, store, logs } = await startDocumentApp(t, {
      // Makes the history entry, the last step of every change, fail on demand.
      wrapStore: (inner) => ({
        ...inner,
        transaction: (work) =>
          inner.transaction((repos) =>
            work({
              ...repos,
              activity: {
                ...repos.activity,
                create: async (...args) => {
                  if (control.fail) throw new Error('storage failed');
                  return repos.activity.create(...args);
                },
              },
            }),
          ),
      }),
    });
    const asha = await signUp();
    const document = await asha.addDocument();
    const responses = [
      await asha.as('POST', '/documents', sampleDocument({ type: 'Visa' })), // invalid
      await asha.as('POST', '/documents', sampleDocument({ unknown: 1 })),
      await asha.as('PATCH', `/documents/${document.id}`, { number: SECRET_NUMBER, holder: '' }),
      await asha.as('GET', '/documents/missing'),
      await asha.as('PATCH', '/documents/missing', { number: SECRET_NUMBER }),
    ];
    control.fail = true;
    for (const [method, path, body] of [
      ['POST', '/documents', sampleDocument()],
      ['PATCH', `/documents/${document.id}`, { number: SECRET_NUMBER, notes: SECRET_NOTES }],
      ['DELETE', `/documents/${document.id}`],
    ]) {
      const res = await asha.as(method, path, body);
      assert.equal(res.status, 500);
      assert.equal(res.error.message, 'Something went wrong');
      responses.push(res);
    }

    assert.equal(logs.length, 3);
    const activity = JSON.stringify(await store.repos.activity.list(asha.user.id));
    const everything = [activity, ...logs, ...responses.map((r) => r.text)].join('\n');
    for (const secret of [SECRET_NUMBER, SECRET_NOTES]) {
      assert.ok(!everything.includes(secret), `${secret} must not leak`);
    }
    // Nothing from the failed changes was kept.
    assert.deepEqual(await asha.documents(), [document]);
  });
});

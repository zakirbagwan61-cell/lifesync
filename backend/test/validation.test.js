import assert from 'node:assert/strict';
import { once } from 'node:events';
import { describe, test } from 'node:test';
import express from 'express';
import { z } from 'zod';
import { createErrorHandler } from '../src/middleware/errorHandler.js';
import { MAX_FIELD_NAME, validate } from '../src/middleware/validate.js';
import {
  flag,
  money,
  oneOf,
  optionalDate,
  optionalText,
  requiredDate,
  requiredText,
  timeOfDay,
} from '../src/validation/fields.js';

// The first error message for a value, or null when it is accepted.
const check = (rule, value) => rule.safeParse(value).error?.issues[0].message ?? null;

describe('field rules', () => {
  test('text is trimmed, required when asked, and length limited', () => {
    const rule = requiredText('Bill name', 5);

    assert.equal(rule.parse('  Rent '), 'Rent');
    assert.equal(check(rule, undefined), 'Bill name is required');
    assert.equal(check(rule, '   '), 'Bill name is required');
    assert.equal(check(rule, 7), 'Bill name must be text');
    assert.equal(check(rule, 'abcdef'), 'Bill name cannot be longer than 5 characters');
    assert.equal(optionalText('Notes', 5).parse(''), '');
  });

  test('money is positive, at most ₹1 crore and two decimals', () => {
    const rule = money('Amount');

    for (const good of [0.01, 1.15, 1234.5, 10_000_000]) assert.equal(check(rule, good), null);
    assert.equal(check(rule, 0), 'Amount must be greater than 0');
    assert.equal(check(rule, -1), 'Amount must be greater than 0');
    assert.equal(check(rule, 10_000_001), 'Amount cannot be more than 1,00,00,000');
    assert.equal(check(rule, 1.234), 'Amount can have at most 2 decimal places');
    for (const bad of ['500', NaN, Infinity]) {
      assert.equal(check(rule, bad), 'Amount must be a number');
    }
  });

  // Large amounts once failed: multiplying by 100 adds more rounding noise than the old limit allowed.
  test('money accepts every paise value up to the maximum', () => {
    const rule = money('Amount');

    for (const good of [8_388_608.46, 9_999_999.99]) assert.equal(check(rule, good), null);
    const rejected = [];
    for (let paise = 999_900_000; paise <= 1_000_000_000; paise += 1) {
      if (!rule.safeParse(paise / 100).success) rejected.push(paise / 100);
    }
    assert.deepEqual(rejected.slice(0, 5), []);
  });

  test('money rejects a third decimal place at any size', () => {
    const rule = money('Amount');

    for (const bad of [0.001, 1.005, 8_388_608.461, 9_999_999.999, 9_999_999.990001]) {
      assert.equal(check(rule, bad), 'Amount can have at most 2 decimal places', String(bad));
    }
  });

  test('dates are real and between 1900 and 2100', () => {
    const rule = requiredDate('Due date');

    assert.equal(check(rule, '2028-02-29'), null);
    assert.equal(check(rule, ''), 'Due date is required');
    assert.equal(check(rule, '2026-02-30'), 'Due date must be a valid date (YYYY-MM-DD)');
    assert.equal(check(rule, '1899-12-31'), 'Due date must be between 1900 and 2100');
    assert.equal(check(rule, '2101-01-01'), 'Due date must be between 1900 and 2100');
    assert.equal(check(optionalDate('Expiry date'), ''), null);
  });

  test('times, choices and checkboxes', () => {
    assert.equal(check(timeOfDay('Time'), '23:59'), null);
    for (const bad of ['24:00', '9:30', '12:60']) {
      assert.match(check(timeOfDay('Time'), bad), /must be a time/);
    }
    const cycle = oneOf('Billing cycle', ['Monthly', 'Yearly']);
    assert.equal(check(cycle, 'Weekly'), 'Billing cycle must be one of: Monthly, Yearly');
    assert.equal(check(cycle, undefined), 'Billing cycle is required');
    assert.equal(check(flag('Auto-renew'), 'yes'), 'Auto-renew must be true or false');
  });

  test('text refuses control characters other than tabs and line breaks', () => {
    const rule = optionalText('Notes', 50);

    for (const good of ['a\tb', 'line one\nline two\r\nline three', 'Café ₹ 😀 مرحبا']) {
      assert.equal(check(rule, good), null, JSON.stringify(good));
    }
    for (const code of [0x00, 0x07, 0x08, 0x1b, 0x1f, 0x7f, 0x85, 0x9b]) {
      const value = `a${String.fromCharCode(code)}b`;
      assert.equal(check(rule, value), 'Notes contains characters that are not allowed', String(code));
    }
  });

  test('a partial update never fills in fields that were not sent', () => {
    const update = z.strictObject({ title: requiredText('Title', 20), done: flag('Done') }).partial();
    assert.deepEqual(update.parse({}), {});
  });
});

describe('validate middleware', () => {
  async function serve(t) {
    const app = express();
    app.use(express.json());
    app.post(
      '/items/:id',
      validate({
        params: z.strictObject({ id: z.string().regex(/^\d+$/, 'Bad id') }),
        query: z.strictObject({ mode: oneOf('Mode', ['a', 'b']).optional() }),
        body: z.strictObject({ title: requiredText('Title', 20), amount: money('Amount') }),
      }),
      (req, res) => res.json(req.validated),
    );
    app.use(createErrorHandler({ logger: { error() {} } }));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}`;
    return async (path, body, type = 'application/json') => {
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': type },
        body,
      });
      return { status: res.status, text: await res.text() };
    };
  }

  test('passes checked values to the controller', async (t) => {
    const post = await serve(t);
    const { status, text } = await post('/items/7?mode=a', '{"title":" Rent ","amount":5}');

    assert.equal(status, 200);
    assert.deepEqual(JSON.parse(text), {
      params: { id: '7' },
      query: { mode: 'a' },
      body: { title: 'Rent', amount: 5 },
    });
  });

  test('reports one message per field without repeating values', async (t) => {
    const post = await serve(t);
    const { status, text } = await post(
      '/items/x?mode=secret-mode',
      '{"title":"","amount":-1,"userId":"secret-user","__proto__":"secret-proto"}',
    );

    assert.equal(status, 400);
    const { error } = JSON.parse(text);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.fields.id, 'Bad id');
    assert.equal(error.fields.mode, 'Mode must be one of: a, b');
    assert.equal(error.fields.title, 'Title is required');
    assert.equal(error.fields.amount, 'Amount must be greater than 0');
    assert.equal(error.fields.userId, 'Unknown field');
    assert.ok(!text.includes('secret-'));
  });

  test('cuts long unknown field names short', async (t) => {
    const post = await serve(t);
    const long = 'k'.repeat(50_000);
    const { status, text } = await post(
      `/items/1?${'q'.repeat(2_000)}=1`,
      JSON.stringify({ title: 'Rent', amount: 5, [long]: 1, short: 1 }),
    );

    assert.equal(status, 400);
    assert.deepEqual(Object.keys(JSON.parse(text).error.fields).sort(), [
      `${'k'.repeat(MAX_FIELD_NAME)}…`,
      `${'q'.repeat(MAX_FIELD_NAME)}…`,
      'short',
    ]);
    assert.ok(text.length < 1_000);
  });

  test('without rules, accepts no query or body fields', async (t) => {
    const app = express();
    app.use(express.json());
    app.post('/none', validate(), (req, res) => res.json(req.validated));
    app.use(createErrorHandler({ logger: { error() {} } }));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const post = async (path, body) => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        method: 'POST',
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body,
      });
      return { status: res.status, ...(await res.json()) };
    };

    for (const body of [undefined, '{}']) {
      assert.deepEqual(await post('/none', body), { status: 200, query: {}, body: {} });
    }
    assert.equal((await post('/none?a=1')).error.fields.a, 'Unknown field');
    assert.equal((await post('/none', '{"b":1}')).error.fields.b, 'Unknown field');
    assert.equal((await post('/none', '[]')).error.message, 'Request body must be a JSON object');
  });

  test('requires a JSON object as the body', async (t) => {
    const post = await serve(t);
    for (const [body, type] of [
      ['[1]', 'application/json'],
      ['title=a', 'text/plain'],
    ]) {
      const { status, text } = await post('/items/1', body, type);
      assert.equal(status, 400);
      assert.equal(JSON.parse(text).error.message, 'Request body must be a JSON object');
    }
  });
});

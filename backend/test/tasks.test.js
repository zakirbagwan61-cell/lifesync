// Creating, reading, changing, completing and protecting tasks over HTTP.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sampleTask, startTaskApp } from '../test-support/taskTestApp.js';

const PUBLIC_FIELDS = [
  'completed',
  'completedAt',
  'createdAt',
  'daysUntilDeadline',
  'deadline',
  'dueState',
  'id',
  'priority',
  'title',
  'updatedAt',
];

const routes = (id) => [
  ['GET', '/tasks'],
  ['POST', '/tasks'],
  ['GET', `/tasks/${id}`],
  ['PATCH', `/tasks/${id}`],
  ['DELETE', `/tasks/${id}`],
  ['PATCH', `/tasks/${id}/complete`],
  ['PATCH', `/tasks/${id}/reopen`],
];

describe('POST /api/tasks', () => {
  test('creates a pending task and returns only public fields', async (t) => {
    const { signUp, store } = await startTaskApp(t);
    const asha = await signUp();

    const res = await asha.as('POST', '/tasks', sampleTask({ title: '  Pay fees ' }));

    assert.equal(res.status, 201);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { task } = res.data;
    assert.deepEqual(Object.keys(task).sort(), PUBLIC_FIELDS);
    assert.equal(task.title, 'Pay fees');
    assert.equal(task.completed, false);
    assert.equal(task.completedAt, null);
    assert.equal(task.dueState, 'pending');
    assert.equal(task.daysUntilDeadline, 9);
    const stored = await store.repos.tasks.findById(asha.user.id, task.id);
    assert.equal(stored.userId, asha.user.id);
  });

  test('allows duplicate titles and past deadlines', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    await asha.addTask();
    const late = await asha.addTask({ deadline: '2026-11-20' });

    assert.equal(late.dueState, 'overdue');
    assert.equal(late.daysUntilDeadline, -11);
    assert.equal((await asha.tasks()).length, 2);
  });

  const invalid = [
    ['title', { title: '' }, /required/],
    ['title', { title: '   ' }, /required/],
    ['title', { title: 'x'.repeat(101) }, /100 characters/],
    ['title', { title: 5 }, /must be text/],
    ['priority', { priority: 'Urgent' }, /one of: High, Medium, Low/],
    ['priority', { priority: 'high' }, /one of: High, Medium, Low/],
    ['deadline', { deadline: '' }, /required/],
    ['deadline', { deadline: '2026-02-30' }, /valid date/],
    ['deadline', { deadline: '10/12/2026' }, /valid date/],
    ['deadline', { deadline: '1899-12-31' }, /between 1900 and 2100/],
    ['deadline', { deadline: '2101-01-01' }, /between 1900 and 2100/],
  ];
  for (const [field, extra, message] of invalid) {
    test(`rejects ${field} ${JSON.stringify(extra[field])}`, async (t) => {
      const { signUp } = await startTaskApp(t);
      const asha = await signUp();

      const res = await asha.as('POST', '/tasks', sampleTask(extra));

      assert.equal(res.status, 400);
      assert.equal(res.error.code, 'VALIDATION_ERROR');
      assert.match(res.error.fields[field], message);
      assert.deepEqual(await asha.tasks(), []);
    });
  }

  test('reports every missing field', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();

    const res = await asha.as('POST', '/tasks', {});

    assert.deepEqual(Object.keys(res.error.fields).sort(), ['deadline', 'priority', 'title']);
  });

  test('refuses fields the server controls', async (t) => {
    const { signUp, store } = await startTaskApp(t);
    const asha = await signUp();
    const ben = await signUp('Ben');
    const forbidden = {
      id: 'chosen-id',
      userId: ben.user.id,
      completed: true,
      completedAt: '2026-01-01',
      dueState: 'completed',
      createdAt: '2000-01-01T00:00:00.000Z',
    };

    const res = await asha.as('POST', '/tasks', sampleTask(forbidden));

    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.error.fields).sort(), Object.keys(forbidden).sort());
    assert.equal(await store.repos.tasks.count(ben.user.id), 0);
    assert.equal(await store.repos.tasks.count(asha.user.id), 0);
  });
});

describe('GET /api/tasks', () => {
  test('sorts by deadline, then priority, then creation order', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    await asha.addTask({ title: 'late', deadline: '2027-01-01' });
    await asha.addTask({ title: 'low', deadline: '2026-12-05', priority: 'Low' });
    await asha.addTask({ title: 'high', deadline: '2026-12-05', priority: 'High' });
    await asha.addTask({ title: 'medium', deadline: '2026-12-05', priority: 'Medium' });
    await asha.addTask({ title: 'tie one', deadline: '2026-12-06' });
    await asha.addTask({ title: 'tie two', deadline: '2026-12-06' });
    await asha.addTask({ title: 'overdue', deadline: '2026-11-01', priority: 'Low' });

    const titles = (await asha.tasks()).map((task) => task.title);

    assert.deepEqual(titles, [
      'overdue',
      'high',
      'medium',
      'low',
      'tie one',
      'tie two',
      'late',
    ]);
  });

  test('returns every task when no status is given', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    const done = await asha.addTask({ title: 'done' });
    await asha.addTask({ title: 'open' });
    await asha.addTask({ title: 'late', deadline: '2026-11-01' });
    await asha.complete(done);

    assert.equal((await asha.tasks()).length, 3);
  });

  test('filters by status and priority', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    const done = await asha.addTask({ title: 'done', deadline: '2026-11-01' });
    await asha.addTask({ title: 'overdue', deadline: '2026-11-02', priority: 'Low' });
    await asha.addTask({ title: 'open' });
    await asha.complete(done);
    const names = async (query) => (await asha.tasks(query)).map((task) => task.title);

    assert.deepEqual(await names('?status=completed'), ['done']);
    assert.deepEqual(await names('?status=pending'), ['overdue', 'open']);
    assert.deepEqual(await names('?status=overdue'), ['overdue']); // a completed task is never overdue
    assert.deepEqual(await names('?priority=Low'), ['overdue']);
    assert.deepEqual(await names('?status=pending&priority=High'), ['open']);
  });

  test('rejects an unknown filter value or query field', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();

    const status = await asha.as('GET', '/tasks?status=all');
    const priority = await asha.as('GET', '/tasks?priority=Urgent');
    const extra = await asha.as('GET', '/tasks?userId=1');

    assert.equal(status.status, 400);
    assert.match(status.error.fields.status, /one of: pending, overdue, completed/);
    assert.equal(priority.status, 400);
    assert.equal(extra.status, 400);
  });

  test('lists nothing for a new account, and gets one task by id', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    assert.deepEqual(await asha.tasks(), []);
    const task = await asha.addTask();

    const res = await asha.as('GET', `/tasks/${task.id}`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.data.task, task);
  });
});

describe('due state', () => {
  test('follows the boundaries of the frontend’s Tasks page', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    const state = async (deadline) => (await asha.addTask({ deadline })).dueState;

    assert.equal(await state('2026-11-30'), 'overdue');
    assert.equal(await state('2026-12-01'), 'soon');
    assert.equal(await state('2026-12-03'), 'soon');
    assert.equal(await state('2026-12-04'), 'pending');
  });

  test('follows the user’s time zone for today', async (t) => {
    const { signUp, time } = await startTaskApp(t);
    const asha = await signUp();
    await asha.addTask({ deadline: '2026-12-01' });
    assert.equal((await asha.tasks())[0].dueState, 'soon');

    // 20:00 UTC on 1 December is already 2 December in India.
    time.now = Date.parse('2026-12-01T20:00:00Z');
    assert.equal((await asha.tasks())[0].dueState, 'overdue');
  });
});

describe('PATCH /api/tasks/:id', () => {
  test('changes only the fields sent', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    const task = await asha.addTask();

    const res = await asha.as('PATCH', `/tasks/${task.id}`, { priority: 'Low' });

    assert.equal(res.status, 200);
    assert.equal(res.data.task.priority, 'Low');
    assert.equal(res.data.task.title, task.title);
    assert.equal(res.data.task.deadline, task.deadline);
    assert.equal(res.data.task.createdAt, task.createdAt);
  });

  test('a completed task can be edited and stays completed', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    const task = await asha.addTask();
    const done = (await asha.complete(task)).data.task;

    const res = await asha.as('PATCH', `/tasks/${task.id}`, { title: 'Renamed', deadline: '2026-11-01' });

    assert.equal(res.data.task.title, 'Renamed');
    assert.equal(res.data.task.completed, true);
    assert.equal(res.data.task.completedAt, done.completedAt);
    assert.equal(res.data.task.dueState, 'completed');
  });

  test('rejects empty, invalid and protected changes', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    const ben = await signUp('Ben');
    const task = await asha.addTask();
    const patch = (body) => asha.as('PATCH', `/tasks/${task.id}`, body);

    assert.equal((await patch({})).error.fields.body, 'Send at least one field to change');
    assert.equal((await patch({ priority: 'Urgent' })).status, 400);
    assert.equal((await patch({ completed: true })).status, 400);
    assert.equal((await patch({ completedAt: '2026-12-01' })).status, 400);
    assert.equal((await patch({ userId: ben.user.id })).status, 400);
    assert.deepEqual(await asha.tasks(), [task]);
  });
});

describe('DELETE /api/tasks/:id', () => {
  test('deletes the task and says which one', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    const task = await asha.addTask();

    const res = await asha.as('DELETE', `/tasks/${task.id}`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { deletedTaskId: task.id });
    assert.deepEqual(await asha.tasks(), []);
    assert.equal((await asha.as('DELETE', `/tasks/${task.id}`)).status, 404);
  });
});

describe('complete and reopen', () => {
  test('completing records today’s date in the user’s time zone', async (t) => {
    const { signUp, time } = await startTaskApp(t);
    const asha = await signUp();
    const first = await asha.addTask();
    const second = await asha.addTask();

    const a = await asha.complete(first);
    time.now = Date.parse('2026-12-01T20:00:00Z'); // already 2 December in India
    const b = await asha.complete(second);

    assert.equal(a.status, 200);
    assert.equal(a.data.task.completed, true);
    assert.equal(a.data.task.completedAt, '2026-12-01');
    assert.equal(a.data.task.dueState, 'completed');
    assert.equal(b.data.task.completedAt, '2026-12-02');
    assert.deepEqual(Object.keys(a.data.task).sort(), PUBLIC_FIELDS);
  });

  test('reopening clears the completion date', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    const task = await asha.addTask();
    await asha.complete(task);

    const res = await asha.reopen(task);

    assert.equal(res.status, 200);
    assert.equal(res.data.task.completed, false);
    assert.equal(res.data.task.completedAt, null);
    assert.equal(res.data.task.dueState, 'pending');
  });

  test('repeating either action gives 409 and changes nothing', async (t) => {
    const { signUp, store } = await startTaskApp(t);
    const asha = await signUp();
    const task = await asha.addTask();

    const early = await asha.reopen(task);
    await asha.complete(task);
    const history = await asha.history();
    const again = await asha.complete(task);

    assert.equal(early.status, 409);
    assert.equal(early.error.code, 'TASK_NOT_COMPLETED');
    assert.equal(again.status, 409);
    assert.equal(again.error.code, 'TASK_ALREADY_COMPLETED');
    assert.deepEqual(await asha.history(), history);
    const stored = await store.repos.tasks.findById(asha.user.id, task.id);
    assert.equal(stored.completedAt, '2026-12-01');
  });

  test('two completions at once give one success and one conflict', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    const task = await asha.addTask();

    const results = await Promise.all([asha.complete(task), asha.complete(task)]);

    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const completed = (await asha.history()).filter((entry) => entry.action === 'completed');
    assert.equal(completed.length, 1);
  });

  test('take no input', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    const task = await asha.addTask();

    const res = await asha.as('PATCH', `/tasks/${task.id}/complete`, { completed: false });

    assert.equal(res.status, 400);
    assert.equal((await asha.tasks())[0].completed, false);
  });
});

describe('task activity', () => {
  test('records every kind of change with the task title', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();

    const task = await asha.addTask({ title: 'Pay fees' });
    await asha.as('PATCH', `/tasks/${task.id}`, { title: 'Pay school fees' });
    await asha.complete(task);
    await asha.reopen(task);
    await asha.as('DELETE', `/tasks/${task.id}`);

    const history = await asha.history();
    assert.deepEqual(
      history.map(({ type, action, title, itemId }) => ({ type, action, title, itemId })),
      [
        { type: 'task', action: 'added', title: 'Pay fees', itemId: task.id },
        { type: 'task', action: 'updated', title: 'Pay school fees', itemId: task.id },
        { type: 'task', action: 'completed', title: 'Pay school fees', itemId: task.id },
        { type: 'task', action: 'reopened', title: 'Pay school fees', itemId: task.id },
        { type: 'task', action: 'deleted', title: 'Pay school fees', itemId: task.id },
      ],
    );
  });

  test('records nothing for rejected or failed requests', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp();
    const task = await asha.addTask();
    const before = (await asha.history()).length;

    await asha.as('POST', '/tasks', sampleTask({ title: '' }));
    await asha.as('PATCH', `/tasks/${task.id}`, {});
    await asha.as('PATCH', '/tasks/missing/complete');
    await asha.as('DELETE', '/tasks/missing');
    await asha.reopen(task);

    assert.equal((await asha.history()).length, before);
  });
});

describe('task security', () => {
  test('requires a valid login on every route', async (t) => {
    const { call, signUp, time } = await startTaskApp(t);
    const asha = await signUp();
    const task = await asha.addTask();
    const assertAllRejected = async (token) => {
      for (const [method, path] of routes(task.id)) {
        const res = await call(method, path, { token });
        assert.equal(res.status, 401, `${method} ${path}`);
        assert.equal(res.error.code, 'UNAUTHORIZED');
        assert.ok(!res.text.includes(task.title));
      }
    };

    await assertAllRejected(undefined);
    await assertAllRejected(`${asha.token}x`);
    await asha.as('POST', '/auth/logout');
    await assertAllRejected(asha.token);
    time.now += 25 * 60 * 60 * 1000;
    await assertAllRejected(asha.token);
  });

  test('hides other users’ tasks exactly like missing ones', async (t) => {
    const { signUp } = await startTaskApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    const task = await asha.addTask();
    const before = await asha.tasks();
    const historyBefore = await asha.history();

    for (const [method, path, body] of [
      ['GET', `/tasks/${task.id}`],
      ['PATCH', `/tasks/${task.id}`, { title: 'Hijacked' }],
      ['PATCH', `/tasks/${task.id}/complete`],
      ['PATCH', `/tasks/${task.id}/reopen`],
      ['DELETE', `/tasks/${task.id}`],
    ]) {
      const foreign = await ben.as(method, path, body);
      const missing = await ben.as(method, path.replace(task.id, 'missing-id'), body);
      assert.equal(foreign.status, 404, `${method} ${path}`);
      assert.equal(foreign.error.code, 'TASK_NOT_FOUND');
      assert.deepEqual(foreign.error, missing.error);
    }

    assert.deepEqual(await ben.tasks(), []);
    assert.deepEqual(await asha.tasks(), before);
    assert.deepEqual(await asha.history(), historyBefore);
    assert.deepEqual(await ben.history(), []);
  });

  test('removes a user’s tasks with the account, and nobody else’s', async (t) => {
    const { signUp, store } = await startTaskApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await asha.addTask();
    await ben.addTask();

    await asha.as('DELETE', '/auth/me', { password: asha.password });

    assert.equal(await store.repos.tasks.count(asha.user.id), 0);
    assert.equal(await store.repos.tasks.count(ben.user.id), 1);
  });

  // Simulates a logout or deletion that lands after authentication but before saving.
  const interruptions = {
    logout: (users, id) => users.update(id, { tokenVersion: 99 }),
    'account deletion': (users, id) => users.delete(id),
  };
  const changes = {
    create: () => ['POST', '/tasks', sampleTask()],
    update: (existing) => ['PATCH', `/tasks/${existing.id}`, { title: 'Changed' }],
    delete: (existing) => ['DELETE', `/tasks/${existing.id}`],
    complete: (existing) => ['PATCH', `/tasks/${existing.id}/complete`],
  };
  for (const [event, interrupt] of Object.entries(interruptions)) {
    for (const [change, request] of Object.entries(changes)) {
      test(`saves nothing if a ${event} happens during ${change}`, async (t) => {
        const control = { interrupt: null };
        const { signUp, store } = await startTaskApp(t, {
          wrapStore: (inner) => ({
            ...inner,
            transaction: async (work) => {
              await control.interrupt?.();
              return inner.transaction(work);
            },
          }),
        });
        const asha = await signUp();
        const existing = await asha.addTask();
        const tasks = await store.repos.tasks.list(asha.user.id);
        const history = await asha.history();
        control.interrupt = () => interrupt(store.repos.users, asha.user.id);

        const res = await asha.as(...request(existing));

        assert.equal(res.status, 401);
        assert.deepEqual(await store.repos.tasks.list(asha.user.id), tasks);
        assert.deepEqual(await asha.history(), history);
      });
    }
  }

  test('a failed history write undoes the whole change', async (t) => {
    const control = { fail: false };
    const { signUp, store } = await startTaskApp(t, {
      wrapStore: (inner) => ({
        ...inner,
        transaction: (work) =>
          inner.transaction((repos) =>
            work({
              ...repos,
              activity: {
                ...repos.activity,
                create: async (...args) => {
                  if (control.fail) throw new Error('history is down');
                  return repos.activity.create(...args);
                },
              },
            }),
          ),
      }),
    });
    const asha = await signUp();
    const task = await asha.addTask();
    control.fail = true;

    const res = await asha.complete(task);

    assert.equal(res.status, 500);
    const stored = await store.repos.tasks.findById(asha.user.id, task.id);
    assert.equal(stored.completed, false);
    assert.equal(stored.completedAt, null);
  });
});

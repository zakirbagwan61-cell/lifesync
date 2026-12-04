// Task rules: reading, changing, completing and reopening.
import { dateInZone } from '../utils/dates.js';
import { describeDue } from '../utils/dueState.js';
import { HttpError } from '../utils/httpError.js';
import { createRecordLimits } from '../utils/recordLimits.js';
import { requireActiveUser } from './session.js';

// A task that does not exist and another user's task give exactly the same answer.
const notFound = () => new HttpError(404, 'TASK_NOT_FOUND', 'Task not found');

const PRIORITY_RANK = { High: 0, Medium: 1, Low: 2 };

// The owner stays inside the server.
const toPublicTask = (task, today) => {
  const { dueState, daysUntil } = describeDue(task.deadline, task.completed, today);
  return {
    id: task.id,
    title: task.title,
    priority: task.priority,
    deadline: task.deadline,
    completed: task.completed,
    completedAt: task.completedAt,
    dueState,
    daysUntilDeadline: daysUntil,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
};

// Earliest deadline first, then higher priority. Sorting is stable, so ties keep creation order.
const byDeadlineThenPriority = (a, b) =>
  a.deadline.localeCompare(b.deadline) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];

export function createTaskService({
  store,
  activity,
  clock = () => new Date(),
  recordLimits = createRecordLimits(),
}) {
  const todayFor = (user) => dateInZone(clock(), user.timeZone);

  const log = (repos, ownerId, action, task) =>
    activity.record(ownerId, { type: 'task', action, title: task.title, itemId: task.id }, repos);

  // Every change runs in one transaction that first confirms the session is still valid.
  const change = (session, work) =>
    store.transaction(async (repos) => {
      const user = await requireActiveUser(repos.users, session);
      return work({ repos, ownerId: user.id, today: todayFor(user) });
    });

  // Completing and reopening share their steps. The expected state makes a repeat fail with 409,
  // even if two requests arrive together.
  const setCompleted = (session, id, { completed, action, conflict }) =>
    change(session, async ({ repos, ownerId, today }) => {
      if (!(await repos.tasks.findById(ownerId, id))) throw notFound();
      const task = await repos.tasks.update(
        ownerId,
        id,
        { completed, completedAt: completed ? today : null },
        { expect: { completed: !completed } },
      );
      if (!task) throw new HttpError(409, conflict.code, conflict.message);
      await log(repos, ownerId, action, task);
      return toPublicTask(task, today);
    });

  return {
    async list(user, { status, priority } = {}) {
      const where = {};
      if (priority) where.priority = priority;
      if (status) where.completed = status === 'completed';

      const today = todayFor(user);
      const tasks = (await store.repos.tasks.list(user.id, where))
        .map((task) => toPublicTask(task, today))
        .filter((task) => status !== 'overdue' || task.dueState === 'overdue');
      return tasks.sort(byDeadlineThenPriority);
    },

    async get(user, id) {
      const task = await store.repos.tasks.findById(user.id, id);
      if (!task) throw notFound();
      return toPublicTask(task, todayFor(user));
    },

    create: (session, data) =>
      change(session, async ({ repos, ownerId, today }) => {
        await recordLimits.ensureRoom(repos, ownerId, 'tasks');
        const task = await repos.tasks.create(ownerId, {
          ...data,
          completed: false,
          completedAt: null,
        });
        await log(repos, ownerId, 'added', task);
        return toPublicTask(task, today);
      }),

    update: (session, id, changes) =>
      change(session, async ({ repos, ownerId, today }) => {
        const task = await repos.tasks.update(ownerId, id, changes);
        if (!task) throw notFound();
        await log(repos, ownerId, 'updated', task);
        return toPublicTask(task, today);
      }),

    remove: (session, id) =>
      change(session, async ({ repos, ownerId }) => {
        const task = await repos.tasks.delete(ownerId, id);
        if (!task) throw notFound();
        await log(repos, ownerId, 'deleted', task);
        return task.id;
      }),

    complete: (session, id) =>
      setCompleted(session, id, {
        completed: true,
        action: 'completed',
        conflict: { code: 'TASK_ALREADY_COMPLETED', message: 'This task is already completed' },
      }),

    reopen: (session, id) =>
      setCompleted(session, id, {
        completed: false,
        action: 'reopened',
        conflict: { code: 'TASK_NOT_COMPLETED', message: 'This task is not completed' },
      }),
  };
}

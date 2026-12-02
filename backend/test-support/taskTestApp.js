// Task tests reuse the bill test app: it starts the whole API with a controllable clock.
import assert from 'node:assert/strict';
import { startBillApp } from './billTestApp.js';

export { START } from './billTestApp.js';

export const sampleTask = (extra = {}) => ({
  title: 'Pay school fees',
  priority: 'High',
  deadline: '2026-12-10',
  ...extra,
});

export async function startTaskApp(t, options) {
  const app = await startBillApp(t, options);

  async function signUp(name) {
    const user = await app.signUp(name);
    return {
      ...user,
      async addTask(extra) {
        const res = await user.as('POST', '/tasks', sampleTask(extra));
        assert.equal(res.status, 201, res.text);
        return res.data.task;
      },
      async tasks(query = '') {
        return (await user.as('GET', `/tasks${query}`)).data.tasks;
      },
      complete: (task) => user.as('PATCH', `/tasks/${task.id}/complete`),
      reopen: (task) => user.as('PATCH', `/tasks/${task.id}/reopen`),
    };
  }

  return { ...app, signUp };
}

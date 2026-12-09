// The task actions of API mode: the same names as in the LocalStorage data layer, but each sends one
// request through the write layer (context/AccountWrites.js) and returns a promise of its outcome.
// The server dates a completion and logs the activity itself.
import { createTimeZoneStep } from './timeZone'
import { failed } from './writes'

export const NEW_TASK_KEY = 'tasks:new'
// One key for every change to a task, so two of them can never be on their way at once.
export const taskKey = (id) => `tasks:${id}`

const taskPath = (id) => `/tasks/${encodeURIComponent(id)}`

// `isPending(key)` answers for this moment, not for the last render: an Undo button keeps the
// functions it was given some seconds earlier.
export function createTaskActions({ api, write, edit, isPending }) {
  const sendTimeZone = createTimeZoneStep(api)
  const change = (id, request) => write({ module: 'tasks', key: taskKey(id), ...request })

  return {
    addTask: (values) => write({ module: 'tasks', key: NEW_TASK_KEY, method: 'POST', path: '/tasks', body: values }),
    // `before` is the task as the form was opened with it: only what differs from that is sent.
    updateTask: (id, values, before) =>
      edit({ module: 'tasks', key: taskKey(id), path: taskPath(id), before, values }),
    deleteTask: (id) => change(id, { method: 'DELETE', path: taskPath(id) }),
    // `shown` is the task as the control showed it, so "done" can never turn into "pending" because
    // newer data arrived. With `undo`, a task that is still being saved is reported, not ignored.
    toggleTask: async (id, shown, { undo = false } = {}) => {
      if (undo && isPending(taskKey(id))) {
        return failed('Not undone. This task is still being saved. You can reopen it from the Completed filter.')
      }
      if (shown.completed) return change(id, { method: 'PATCH', path: `${taskPath(id)}/reopen` })
      return change(id, { method: 'PATCH', path: `${taskPath(id)}/complete`, prepare: sendTimeZone })
    },
  }
}

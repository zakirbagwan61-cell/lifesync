import { describe, expect, it, vi } from 'vitest'
import { createActivityActions, CLEAR_ACTIVITY_KEY } from './activityActions'
import { createReminderActions, snoozeKey } from './reminderActions'

const setup = (pending = false) => {
  const write = vi.fn(async () => ({ status: 'saved', answer: {}, stale: false }))
  const request = vi.fn()
  const actions = createReminderActions({ api: { request }, write, isPending: () => pending })
  return { write, request, actions }
}

describe('reminder actions', () => {
  it('snoozes with PUT in the snoozes module, saving the time zone first', async () => {
    const { write, request, actions } = setup()
    await actions.snoozeReminder('bill-b 1/2', 7)
    const call = write.mock.calls[0][0]
    expect(call).toMatchObject({
      module: 'snoozes',
      key: snoozeKey('bill-b 1/2'),
      method: 'PUT',
      path: '/reminders/snoozes/bill-b%201%2F2',
      body: { days: 7 },
    })
    await call.prepare(new AbortController().signal)
    expect(request).toHaveBeenCalledWith('/auth/me', expect.objectContaining({ method: 'PATCH' }))
  })

  it('uses one key for a snooze and an unsnooze of the same reminder', () => {
    const { write, actions } = setup()
    actions.snoozeReminder('task-t1', 1)
    actions.unsnoozeReminder('task-t1')
    expect(write.mock.calls[0][0].key).toBe(write.mock.calls[1][0].key)
    expect(write.mock.calls[1][0]).toMatchObject({ module: 'snoozes', method: 'DELETE', path: '/reminders/snoozes/task-t1' })
    expect(write.mock.calls[1][0].prepare).toBeUndefined()
  })

  it('reports an Undo while the snooze is still being saved, and sends nothing', async () => {
    const { write, actions } = setup(true)
    await expect(actions.unsnoozeReminder('task-t1', { undo: true })).resolves.toMatchObject({ status: 'failed' })
    expect(write).not.toHaveBeenCalled()
    await actions.unsnoozeReminder('task-t1') // without undo the write layer decides
    expect(write).toHaveBeenCalledTimes(1)
  })
})

describe('activity actions', () => {
  it('clears with DELETE /activity in the activity module', () => {
    const write = vi.fn()
    createActivityActions({ write }).clearActivity()
    expect(write).toHaveBeenCalledWith({ module: 'activity', key: CLEAR_ACTIVITY_KEY, method: 'DELETE', path: '/activity' })
  })
})

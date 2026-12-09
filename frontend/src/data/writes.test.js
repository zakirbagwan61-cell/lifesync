import { describe, expect, it, vi } from 'vitest'
import { changedFields, describeFailure, failed, fieldsToSend, whenSaved } from './writes'

describe('changedFields', () => {
  const before = { id: 'b1', title: 'Rent', amount: 15000, recurring: true, notes: '' }

  it('keeps only the values that differ', () => {
    expect(changedFields(before, { title: 'Rent', amount: 16000, recurring: false, notes: '' })).toEqual({
      amount: 16000,
      recurring: false,
    })
  })

  it('is empty when nothing differs', () => {
    expect(changedFields(before, { title: 'Rent', amount: 15000, recurring: true })).toEqual({})
  })

  it('keeps a value that was cleared', () => {
    expect(changedFields({ ...before, notes: 'old' }, { notes: '' })).toEqual({ notes: '' })
  })
})

describe('describeFailure', () => {
  it.each([
    ['no connection', { status: 0, code: 'NETWORK_ERROR' }],
    ['a timeout', { status: 0, code: 'TIMEOUT' }],
    ['a server fault', { status: 500, code: 'INTERNAL_ERROR' }],
    ['a proxy failure', { status: 502, code: 'HTTP_ERROR' }],
    ['an unreadable success', { status: 200, code: 'INVALID_RESPONSE' }],
    ['something unexpected', new TypeError('boom')],
  ])('cannot tell whether it was saved after %s', (_name, error) => {
    const failure = describeFailure(error)
    expect(failure).toMatchObject({ outcome: 'unknown', reload: true })
    expect(failure.message).toMatch(/may or may not have been saved/)
  })

  it.each([
    [{ status: 404, code: 'BILL_NOT_FOUND' }, true, /no longer exists/],
    [{ status: 409, code: 'BILL_ALREADY_PAID' }, true, /changed elsewhere/],
    [{ status: 409, code: 'RECORD_LIMIT_REACHED' }, true, /record limit/],
    [{ status: 409, code: 'SUBSCRIPTION_RENEWAL_LIMIT' }, true, /renewed past the year 2100/],
    [{ status: 409, code: 'SUBSCRIPTION_CHANGED' }, true, /changed elsewhere/],
    [{ status: 429, code: 'TOO_MANY_REQUESTS', retryAfter: 1 }, false, /about 1 second,/],
    [{ status: 429, code: 'TOO_MANY_REQUESTS' }, false, /a moment/],
    [{ status: 400, code: 'VALIDATION_ERROR' }, false, /did not accept these details/],
    [{ status: 413, code: 'PAYLOAD_TOO_LARGE' }, false, /did not accept this change/],
  ])('knows %o was not saved', (error, reload, message) => {
    const failure = describeFailure(error)
    expect(failure).toMatchObject({ outcome: 'refused', reload })
    expect(failure.message).toMatch(/^Not saved\./)
    expect(failure.message).toMatch(message)
  })

  it.each([
    ['TASK_ALREADY_COMPLETED', 'Nothing changed. It was already marked as done.'],
    ['APPOINTMENT_ALREADY_COMPLETED', 'Nothing changed. It was already marked as done.'],
    ['TASK_NOT_COMPLETED', 'Nothing changed. It was already pending.'],
    ['REMINDER_NOT_FOUND', 'Not snoozed. That reminder no longer exists.'],
    ['REMINDER_NOT_SNOOZABLE', 'Not snoozed. This reminder is already done or is not due soon enough.'],
    ['SNOOZE_NOT_FOUND', 'Nothing changed. It was already unsnoozed.'],
    ['APPOINTMENT_NOT_COMPLETED', 'Nothing changed. It was already pending.'],
  ])('says %s changed nothing, and reloads', (code, message) => {
    expect(describeFailure({ status: 409, code })).toMatchObject({ outcome: 'refused', reload: true, message })
  })

  it('passes on field errors, but never the server message', () => {
    const fields = { title: 'Bill name is required' }
    const failure = describeFailure({ status: 400, code: 'VALIDATION_ERROR', message: 'SERVER TEXT', fields })
    expect(failure.fields).toBe(fields)
    expect(failure.message).not.toContain('SERVER TEXT')
  })
})

describe('whenSaved', () => {
  it('continues at once after a LocalStorage action', () => {
    const onSaved = vi.fn()
    expect(whenSaved(undefined, onSaved)).toBeUndefined()
    expect(onSaved).toHaveBeenCalledOnce()
  })

  it.each([
    ['saved', { status: 'saved' }, 1, 0],
    ['failed', failed('Not saved.'), 0, 1],
    ['ignored', { status: 'ignored' }, 0, 0],
  ])('waits for an API action that is %s', async (_name, outcome, savedTimes, failedTimes) => {
    const onSaved = vi.fn()
    const onFailed = vi.fn()
    const result = whenSaved(Promise.resolve(outcome), onSaved, onFailed)
    expect(onSaved).not.toHaveBeenCalled()
    await expect(result).resolves.toBe(outcome)
    expect(onSaved).toHaveBeenCalledTimes(savedTimes)
    expect(onFailed).toHaveBeenCalledTimes(failedTimes)
  })
})

describe('fieldsToSend', () => {
  const before = { title: 'Rent', amount: 100 }

  it('is the changed fields when nothing is remembered', () => {
    expect(fieldsToSend(before, { title: 'Rent', amount: 200 })).toEqual({ amount: 200 })
    expect(fieldsToSend(before, { ...before }, new Set())).toEqual({})
  })

  it('adds remembered fields even when they equal what the form opened with', () => {
    expect(fieldsToSend(before, { ...before }, new Set(['amount']))).toEqual({ amount: 100 })
    expect(fieldsToSend(before, { title: 'Rent 2', amount: 100 }, new Set(['amount']))).toEqual({ title: 'Rent 2', amount: 100 })
  })

  it('ignores a remembered field the form no longer has', () => {
    expect(fieldsToSend(before, { title: 'Rent' }, new Set(['amount']))).toEqual({})
  })
})

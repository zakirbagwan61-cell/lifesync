// Small rules for saving changes in API mode. Nothing here sends a request or touches browser storage.
//
// A save ends in an "outcome":
//   { status: 'saved', answer, stale }    `stale`: saved, but the lists could not be loaded again
//   { status: 'failed', message, fields } `fields` ({ name: message }) only for field errors
//   { status: 'ignored' }                 nothing to tell: a repeated click, or the session ended

export const IGNORED = Object.freeze({ status: 'ignored' })

export const failed = (message, fields) => ({ status: 'failed', message, fields })

// The values that differ from the record the form was opened with. Only these are sent, so a field
// the user did not touch cannot overwrite a newer value saved elsewhere.
export function changedFields(before, values) {
  return Object.fromEntries(Object.entries(values).filter(([name, value]) => value !== before[name]))
}

// What an edit sends, given fields an earlier edit of the same item left unconfirmed (`remembered`, a
// set of field names). The server may hold such a value although the form's `before` does not show
// it, so these are sent again even when they equal `before`.
export function fieldsToSend(before, values, remembered) {
  const body = changedFields(before, values)
  if (remembered) for (const name of remembered) if (name in values) body[name] = values[name]
  return body
}

const UNCONFIRMED =
  'The server did not confirm this change, so it may or may not have been saved. Check before trying again.'

// Finishing, reopening, snoozing or unsnoozing what is already so, or no longer possible: nothing was
// lost, so it is not called a failure to save.
const ALREADY_SO = {
  REMINDER_NOT_FOUND: 'Not snoozed. That reminder no longer exists.',
  REMINDER_NOT_SNOOZABLE: 'Not snoozed. This reminder is already done or is not due soon enough.',
  SNOOZE_NOT_FOUND: 'Nothing changed. It was already unsnoozed.',
  TASK_ALREADY_COMPLETED: 'Nothing changed. It was already marked as done.',
  APPOINTMENT_ALREADY_COMPLETED: 'Nothing changed. It was already marked as done.',
  TASK_NOT_COMPLETED: 'Nothing changed. It was already pending.',
  APPOINTMENT_NOT_COMPLETED: 'Nothing changed. It was already pending.',
}

// What a failed request means. The messages are the app's own: the server's are not quoted, except for
// field errors, which the form shows beside the field.
//   outcome: 'refused'  the change was not saved
//            'unknown'  it may have been saved: no answer, a server fault or an unreadable answer
//   reload:  whether the data on screen should be loaded again
export function describeFailure({ status = 0, code, fields, retryAfter } = {}) {
  if (!status || status >= 500 || code === 'INVALID_RESPONSE') {
    return { outcome: 'unknown', reload: true, message: UNCONFIRMED }
  }
  const refused = (message, extra) => ({ outcome: 'refused', reload: false, message, ...extra })
  if (code === 'TOO_MANY_REQUESTS') {
    const wait = retryAfter ? `about ${retryAfter} ${retryAfter === 1 ? 'second' : 'seconds'}` : 'a moment'
    return refused(`Not saved. Too many requests. Wait ${wait}, then try again.`)
  }
  if (code === 'VALIDATION_ERROR') return refused('Not saved. The server did not accept these details.', { fields })
  if (code === 'RECORD_LIMIT_REACHED') {
    return refused('Not saved. Your account has reached its record limit.', { reload: true })
  }
  // A 409 of its own: nothing was changed elsewhere, the date is simply as far as it can go.
  if (code === 'SUBSCRIPTION_RENEWAL_LIMIT') {
    return refused('Not saved. A subscription cannot be renewed past the year 2100.', { reload: true })
  }
  if (ALREADY_SO[code]) return refused(ALREADY_SO[code], { reload: true })
  if (status === 404) return refused('Not saved. That item no longer exists.', { reload: true })
  if (status === 409) return refused('Not saved. The item may have been changed elsewhere.', { reload: true })
  return refused('Not saved. The server did not accept this change.')
}

// A step that had to come first failed, so the change itself was never sent.
export function describeNotSent(error) {
  if (error?.code === 'TOO_MANY_REQUESTS') return describeFailure(error).message
  return 'Not saved. The server could not be reached or refused the request. Please try again.'
}

// Runs `onSaved` or `onFailed` for what a data action returned. A LocalStorage action returns nothing
// and has already saved, so `onSaved` runs at once. An API action returns a promise of an outcome,
// which is passed on (a form waits for it, see components/common/ItemForm.jsx).
export function whenSaved(result, onSaved, onFailed) {
  if (typeof result?.then !== 'function') {
    onSaved?.()
    return undefined
  }
  return result.then((outcome) => {
    if (outcome.status === 'saved') onSaved?.(outcome)
    if (outcome.status === 'failed') onFailed?.(outcome)
    return outcome
  })
}

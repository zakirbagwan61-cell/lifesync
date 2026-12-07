// Reads one account's data from the backend, in the shapes the pages already use. Nothing in the app
// calls it yet.
//
//   const data = await loadAccountData(api, { signal })
//   // { bills, documents, subscriptions, tasks, appointments, activity, snoozes }
//
// `api` is the signed-in client (useAuth().api), so the token and a refused token are handled there.
// It is all or nothing: totals and reminders worked out from only some of the lists would be wrong.
// The first failure cancels the other requests and is passed on as the ApiError it was. Cancelling
// through `signal` rejects with the signal's reason, even when every answer has already arrived.
//
// Only the fields the frontend uses are copied. Values the server works out (dueState, monthlyCost
// and so on) are left out, because the browser calculates them itself. Nothing here reads or writes
// browser storage.
import { ApiError } from '../api/client'

const isText = (value) => typeof value === 'string'
const isId = (value) => isText(value) && value !== ''
const isFlag = (value) => typeof value === 'boolean'
const isDay = (value) => isText(value) && /^\d{4}-\d{2}-\d{2}$/.test(value)
const isDayOrEmpty = (value) => value === '' || isDay(value) // "" means no date
const isDayOrNull = (value) => value === null || isDay(value) // null means not paid or not done
const isTime = (value) => isText(value) && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
const isTimestamp = (value) => isText(value) && !Number.isNaN(Date.parse(value))
const oneOf = (...options) => (value) => options.includes(value)

// For each kind of record: the fields to copy, and what each one must look like.
const BILL = {
  id: isId,
  title: isText,
  category: isText,
  amount: Number.isFinite,
  dueDate: isDay,
  recurring: isFlag,
  status: oneOf('pending', 'paid'),
  paidAt: isDayOrNull,
}

const DOCUMENT = {
  id: isId,
  type: isText,
  holder: isText,
  number: isText,
  issueDate: isDayOrEmpty,
  expiryDate: isDayOrEmpty,
  notes: isText,
}

const SUBSCRIPTION = {
  id: isId,
  name: isText,
  cost: Number.isFinite,
  cycle: oneOf('Monthly', 'Yearly'),
  nextRenewal: isDay,
  autoRenew: isFlag,
}

const TASK = {
  id: isId,
  title: isText,
  priority: oneOf('High', 'Medium', 'Low'),
  deadline: isDay,
  completed: isFlag,
  completedAt: isDayOrNull,
}

const APPOINTMENT = {
  id: isId,
  title: isText,
  date: isDay,
  time: isTime,
  location: isText,
  completed: isFlag,
}

const ACTIVITY = {
  id: isId,
  type: oneOf('bill', 'document', 'subscription', 'task', 'appointment'),
  action: isText,
  title: isText,
  timestamp: isTimestamp,
}

const SNOOZE = {
  reminderId: isId,
  snoozedUntil: isDay,
}

// The message names the list, never a value from it.
const unreadable = (name) =>
  new ApiError({ code: 'INVALID_RESPONSE', message: `The server sent ${name} that could not be read` })

function copyRecord(record, shape, name) {
  const copy = {}
  for (const [field, isValid] of Object.entries(shape)) {
    if (!isValid(record?.[field])) throw unreadable(name)
    copy[field] = record[field]
  }
  return copy
}

const listOf = (shape) => (list, name) => list.map((record) => copyRecord(record, shape, name))

// An entry may have no item id. It is then left out, as in the data saved by the browser.
const activityOf = (list, name) =>
  list.map((record) => {
    const entry = copyRecord(record, ACTIVITY, name)
    const { itemId } = record
    if (itemId === undefined || itemId === null) return entry
    if (!isId(itemId)) throw unreadable(name)
    return { ...entry, itemId }
  })

// [{ reminderId, snoozedUntil }] -> { reminderId: 'YYYY-MM-DD' }
const snoozesOf = (list, name) =>
  Object.fromEntries(listOf(SNOOZE)(list, name).map((s) => [s.reminderId, s.snoozedUntil]))

// `name` is both the field of the answer that holds the list and the field of the result.
const RESOURCES = [
  { name: 'bills', path: '/bills', read: listOf(BILL) },
  { name: 'documents', path: '/documents', read: listOf(DOCUMENT) },
  { name: 'subscriptions', path: '/subscriptions', read: listOf(SUBSCRIPTION) },
  { name: 'tasks', path: '/tasks', read: listOf(TASK) },
  { name: 'appointments', path: '/appointments', read: listOf(APPOINTMENT) },
  { name: 'activity', path: '/activity', read: activityOf },
  { name: 'snoozes', path: '/reminders/snoozes', read: snoozesOf },
]

export async function loadAccountData(api, { signal } = {}) {
  signal?.throwIfAborted()

  // One controller for all seven: the caller's cancel and the first failure both stop the rest.
  const controller = new AbortController()
  const cancel = () => controller.abort(signal.reason)
  signal?.addEventListener('abort', cancel)

  const load = async ({ name, path, read }) => {
    const list = (await api.get(path, { signal: controller.signal }))?.[name]
    if (!Array.isArray(list)) throw unreadable(name)
    return [name, read(list, name)]
  }

  try {
    const entries = await Promise.all(RESOURCES.map(load))
    signal?.throwIfAborted()
    return Object.fromEntries(entries)
  } catch (error) {
    controller.abort()
    signal?.throwIfAborted()
    throw error
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}

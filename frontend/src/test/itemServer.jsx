// A small stand-in backend and helpers for the tests that change tasks, appointments, reminder snoozes
// and the activity history from the screens (pages/taskWrites, appointmentWrites, reminderWrites and
// activityWrites tests). Each account has its own data. Completing and reopening answer 409 for a
// repeat, as the real server does; so do snoozing a reminder that cannot be snoozed (404 or 409) and
// unsnoozing one that is not snoozed (404).
import { expect, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import App from '../App'
import AuthRoot from '../auth/AuthRoot'
import { SESSION_KEY } from '../auth/session'
import { AppProvider } from '../context/AppContext'
import { ConfirmProvider } from '../context/ConfirmContext'
import { ToastProvider } from '../context/ToastContext'
import { apiAnswers, ok, refused } from './apiFixtures'

export const SESSION = { token: 'test-token', expiresAt: '2099-01-01T00:00:00.000Z' }
export const USER = { id: 'u1', name: 'Asha Account', email: 'asha@example.test', timeZone: 'Asia/Kolkata' }
export const OTHER = { id: 'u2', name: 'Ravi Account', email: 'ravi@example.test', timeZone: 'Asia/Kolkata' }
export const OTHERS_TASK = { id: 't-ravi', title: 'Ravi errand', priority: 'Low', deadline: '2026-11-27', completed: false, completedAt: null }
export const OTHERS_APPOINTMENT = { id: 'a-ravi', title: 'Ravi checkup', date: '2026-11-27', time: '08:00', location: '', completed: false }
export const OTHERS_ACTIVITY = [
  { id: 'e-ravi', type: 'task', action: 'added', title: 'Ravi errand', itemId: 't-ravi', timestamp: '2026-11-20T08:00:00.000Z' },
]
export const OTHERS_SNOOZE = { reminderId: 'task-t-ravi', snoozedUntil: '2026-12-01' }
const TODAY = '2026-11-24' // the day the tests freeze (test/fixtures.js)
const addDays = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
export const offline = () => Promise.reject(new TypeError('Failed to fetch'))
export const invalid = (fields) => () =>
  new Response(JSON.stringify({ success: false, error: { code: 'VALIDATION_ERROR', message: 'x', fields } }), { status: 400 })

const KINDS = {
  task: { list: 'tasks', one: 'task', deleted: 'deletedTaskId', done: 'TASK_ALREADY_COMPLETED', notDone: 'TASK_NOT_COMPLETED' },
  appointment: {
    list: 'appointments',
    one: 'appointment',
    deleted: 'deletedAppointmentId',
    done: 'APPOINTMENT_ALREADY_COMPLETED',
    notDone: 'APPOINTMENT_NOT_COMPLETED',
  },
}

// `server.next['METHOD /url']` replaces the reply to one kind of request.
export function makeServer() {
  const answers = apiAnswers({ '/api/reminders/snoozes': { snoozes: [] } })
  const server = {
    tasks: answers['/api/tasks'].tasks,
    appointments: answers['/api/appointments'].appointments,
    snoozes: [], // [{ reminderId, snoozedUntil }]
    activity: answers['/api/activity'].activity,
    unsnoozable: new Set(), // reminder ids that answer 409 REMINDER_NOT_SNOOZABLE
    next: {},
    account: USER,
  }
  const mine = (init) => init.headers.Authorization === `Bearer ${SESSION.token}`
  const set = (kind, id, changes) => {
    const { list } = KINDS[kind]
    server[list] = server[list].map((r) => (r.id === id ? { ...r, ...changes } : r))
  }
  const find = (kind, id) => server[KINDS[kind].list].find((r) => r.id === id)

  const reminderIds = () =>
    new Set([
      ...answers['/api/bills'].bills.map((r) => `bill-${r.id}`),
      ...answers['/api/documents'].documents.map((r) => `document-${r.id}`),
      ...answers['/api/subscriptions'].subscriptions.map((r) => `subscription-${r.id}`),
      ...server.tasks.map((r) => `task-${r.id}`),
      ...server.appointments.map((r) => `appointment-${r.id}`),
    ])

  const handleReminderAndActivity = (method, url, body) => {
    const snooze = url.match(/^\/api\/reminders\/snoozes\/(.+)$/)
    if (snooze) {
      const id = decodeURIComponent(snooze[1])
      if (method === 'PUT') {
        if (!reminderIds().has(id)) return refused(404, 'REMINDER_NOT_FOUND')
        if (server.unsnoozable.has(id)) return refused(409, 'REMINDER_NOT_SNOOZABLE')
        const saved = { reminderId: id, snoozedUntil: addDays(TODAY, body.days) }
        server.snoozes = [...server.snoozes.filter((s) => s.reminderId !== id), saved]
        return ok({ snooze: saved })
      }
      if (!server.snoozes.some((s) => s.reminderId === id)) return refused(404, 'SNOOZE_NOT_FOUND')
      server.snoozes = server.snoozes.filter((s) => s.reminderId !== id)
      return ok({ deletedReminderId: id })
    }
    if (method === 'DELETE' && url === '/api/activity') {
      const deleted = server.activity.length
      server.activity = []
      return ok({ deleted })
    }
    return undefined
  }

  const handle = (method, url, body, init) => {
    const special = server.next[`${method} ${url}`]
    if (special) return special(init)
    if (url === '/api/auth/me') return ok({ user: server.account })
    if (url === '/api/auth/logout') return ok({})
    if (url === '/api/auth/login') return ok({ ...SESSION, token: 'second-token', user: OTHER })
    const reminderOrActivity = handleReminderAndActivity(method, url, body)
    if (reminderOrActivity) return reminderOrActivity
    if (method === 'GET') {
      if (url === '/api/reminders/snoozes') return ok({ snoozes: mine(init) ? server.snoozes : [OTHERS_SNOOZE] })
      if (url === '/api/activity') return ok({ activity: mine(init) ? server.activity : OTHERS_ACTIVITY })
      if (url === '/api/tasks') return ok({ tasks: mine(init) ? server.tasks : [OTHERS_TASK] })
      if (url === '/api/appointments') return ok({ appointments: mine(init) ? server.appointments : [OTHERS_APPOINTMENT] })
      return ok(answers[url])
    }
    const match = url.match(/^\/api\/(tasks|appointments)(?:\/([^/]+)(?:\/(complete|reopen))?)?$/)
    const kind = match[1] === 'tasks' ? 'task' : 'appointment'
    const names = KINDS[kind]
    const [, , id, step] = match
    if (method === 'POST') {
      const extra = kind === 'task' ? { completedAt: null } : { location: body.location ?? '' }
      const record = { ...body, id: `${kind[0]}-new`, completed: false, ...extra }
      server[names.list] = [...server[names.list], record]
      return ok({ [names.one]: record })
    }
    if (step) {
      const record = find(kind, id)
      const completing = step === 'complete'
      if (record.completed === completing) return refused(409, completing ? names.done : names.notDone)
      const dated = kind === 'task' ? { completedAt: completing ? '2026-11-24' : null } : {}
      set(kind, id, { completed: completing, ...dated })
      return ok({ [names.one]: find(kind, id) })
    }
    if (method === 'DELETE') {
      server[names.list] = server[names.list].filter((r) => r.id !== id)
      return ok({ [names.deleted]: id })
    }
    set(kind, id, body)
    return ok({ [names.one]: find(kind, id) })
  }

  server.set = set
  server.fetch = vi.fn(async (url, init) => handle(init.method, url, init.body && JSON.parse(init.body), init))
  return server
}

// A reply that is given when the test says so.
export function held() {
  let release
  const reply = () => new Promise((resolve) => (release = resolve))
  return { reply, release: (response) => act(async () => release(response)) }
}

let go
export const navigate = (path) => act(() => go(path))
function Probe() {
  go = useNavigate()
  const { pathname, search } = useLocation()
  return <div data-testid="location">{pathname + search}</div>
}

export async function start(route = '/tasks', { clientOptions, setUp } = {}) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(SESSION))
  const server = makeServer()
  setUp?.(server)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={[route]}>
      <AuthRoot dataSource="api" clientOptions={{ fetch: server.fetch, ...clientOptions }}>
        <AppProvider>
          <ConfirmProvider>
            <ToastProvider>
              <App />
              <Probe />
            </ToastProvider>
          </ConfirmProvider>
        </AppProvider>
      </AuthRoot>
    </MemoryRouter>
  )
  await screen.findByRole('navigation', { name: 'Main navigation' })
  await act(async () => {})
  server.fetch.mockClear()
  return { server, user }
}

// The changes sent, as ['METHOD /url', body].
export const sent = (server) =>
  server.fetch.mock.calls
    .filter(([, init]) => init.method !== 'GET')
    .map(([url, init]) => [`${init.method} ${url}`, init.body && JSON.parse(init.body)])
export const sentPaths = (server) => sent(server).map(([request]) => request)

export const button = (name) => screen.getByRole('button', { name })
export const dialog = () => screen.getByRole('dialog')
export const noDialog = () => expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
export const row = (id) => document.querySelector(`tr[data-item-id="${id}"]`)
export const toast = () => document.querySelector('.toast')
export const toastSays = (text) => waitFor(() => expect(toast()).toHaveTextContent(text))
export const undoButton = () => screen.queryByRole('button', { name: 'Undo' })
export const field = (label) => within(dialog()).getByLabelText(label)
export const confirmWith = (user, name) => user.click(within(dialog()).getByRole('button', { name }))
export const openTab = (user, name) => user.click(screen.getByRole('tab', { name }))
export const everythingSaved = () => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))
export const reminderButton = (title) =>
  within(screen.getByText(title).closest('.reminder-row')).getByRole('button', { name: 'Mark done' })

export async function signOut(user) {
  await user.click(button('Sign out'))
  await confirmWith(user, 'Sign out everywhere')
  await screen.findByRole('heading', { level: 1, name: 'Sign in' })
}

export async function signInAsOther(server, user) {
  server.account = OTHER
  await user.type(screen.getByLabelText('Email'), OTHER.email)
  await user.type(screen.getByLabelText('Password'), 'a test passphrase')
  await user.click(button('Sign in'))
  await screen.findByRole('navigation', { name: 'Main navigation' })
}

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import App from '../App'
import { AppProvider } from '../context/AppContext'
import { ConfirmProvider } from '../context/ConfirmContext'
import { ToastProvider } from '../context/ToastContext'
import { freezeToday } from '../test/render'
import { seedStorage, storageFixture } from '../test/fixtures'
import { apiAnswers } from '../test/apiFixtures'
import AuthRoot, { safeReturnPath } from './AuthRoot'
import { SESSION_KEY } from './session'

// The whole app, put together as in main.jsx, against a stand-in backend.
const USER = { id: 'u1', name: 'Backend Ravi', email: 'ravi@example.test' }
const SESSION = { token: 'test-token', expiresAt: '2099-01-01T00:00:00.000Z' }
const PASSWORD = 'a test passphrase'

const ok = (data, status = 200) => new Response(JSON.stringify({ success: true, data }), { status })
const refused = (status, code, extra) =>
  new Response(JSON.stringify({ success: false, error: { code, message: code, ...extra } }), { status })
const offline = () => Promise.reject(new TypeError('Failed to fetch'))

const defaults = {
  'GET /api/health': () => ok({ status: 'ok', storage: 'memory' }),
  'GET /api/auth/me': () => ok({ user: USER }),
  'POST /api/auth/login': () => ok({ ...SESSION, user: USER }),
  'POST /api/auth/register': () => ok({ ...SESSION, user: USER }, 201),
  'POST /api/auth/logout': () => ok({ message: 'Signed out on all devices' }),
  ...Object.fromEntries(Object.entries(apiAnswers()).map(([url, data]) => [`GET ${url}`, () => ok(data)])),
}

const backend = (routes = {}) => {
  const table = { ...defaults, ...routes }
  return vi.fn(async (url, init) => table[`${init.method} ${url}`]())
}

function Location() {
  const { pathname, search } = useLocation()
  return <div data-testid="location">{pathname + search}</div>
}

function start(route = '/', options = {}) {
  const { fetch = backend(), signedIn = false } = options
  // passing `dataSource: undefined` leaves it to VITE_DATA_SOURCE, as main.jsx does
  const dataSource = 'dataSource' in options ? options.dataSource : 'api'
  if (signedIn) sessionStorage.setItem(SESSION_KEY, JSON.stringify(SESSION))
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={[route]}>
      <AuthRoot dataSource={dataSource} clientOptions={{ fetch }}>
        <AppProvider>
          <ConfirmProvider>
            <ToastProvider>
              <App />
            </ToastProvider>
          </ConfirmProvider>
        </AppProvider>
      </AuthRoot>
      <Location />
    </MemoryRouter>
  )
  return { user, fetch }
}

const at = () => screen.getByTestId('location').textContent
const heading = (name) => screen.findByRole('heading', { level: 1, name })
const sent = (fetch, path) => fetch.mock.calls.filter(([url]) => url === path)
const everythingSaved = () => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))

const fillIn = async (user, values) => {
  for (const [label, text] of Object.entries(values)) await user.type(screen.getByLabelText(label), text)
}

const signIn = async (user) => {
  await fillIn(user, { Email: USER.email, Password: PASSWORD })
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
}

const confirmSignOut = async (user) => {
  await user.click(screen.getByRole('button', { name: 'Sign out' }))
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out everywhere' }))
}

beforeEach(() => {
  freezeToday()
  seedStorage(storageFixture())
  localStorage.setItem('lifesync_user', JSON.stringify('Asha'))
  localStorage.setItem('lifesync-theme', 'light')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('LocalStorage mode (the default)', () => {
  it.each([undefined, 'local'])('is the app as before when VITE_DATA_SOURCE is %s', async (value) => {
    vi.stubEnv('VITE_DATA_SOURCE', value)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    sessionStorage.setItem(SESSION_KEY, 'left alone')
    start('/', { dataSource: value, fetch })

    expect(await heading(/good .*, Asha/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset demo data' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
    expect(screen.queryByText(/read-only: showing/i)).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(SESSION_KEY)).toBe('left alone')
  })

  it('has no sign-in page', async () => {
    start('/login', { dataSource: 'local' })
    expect(await heading('Page not found')).toBeInTheDocument()
  })
})

describe('API mode, signed out', () => {
  it.each(['/', '/bills', '/no-such-page'])('sends %s to the sign-in page without starting the app', async (route) => {
    localStorage.removeItem('lifesync_tasks') // the app would fill this in if it started
    const before = everythingSaved()
    start(route)
    expect(await heading('Sign in')).toBeInTheDocument()
    expect(at()).toBe('/login')
    expect(document.title).toBe('Sign in | LifeSync')
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument()
    expect(everythingSaved()).toEqual(before)
  })

  it.each([
    ['/login', 'Sign in'],
    ['/register', 'Create an account'],
  ])('warns about memory storage at %s', async (route, title) => {
    start(route)
    expect(await screen.findByText(/temporary memory storage/i)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument()
  })

  it.each([
    ['the server cannot be reached', offline],
    ['storage is unavailable', () => refused(503, 'STORAGE_UNAVAILABLE')],
    ['another storage is reported', () => ok({ status: 'ok', storage: 'mongo' })],
  ])('claims nothing about storage when %s, and the form still works', async (_name, health) => {
    const { user, fetch } = start('/login', { fetch: backend({ 'GET /api/health': health }) })
    await waitFor(() => expect(sent(fetch, '/api/health')).toHaveLength(1))
    expect(screen.queryByText(/temporary memory storage/i)).not.toBeInTheDocument()
    await signIn(user)
    expect(await heading(/good .*, Friend/i)).toBeInTheDocument()
  })

  it('checks the fields before sending anything, and focuses the first problem', async () => {
    const { user, fetch } = start('/login')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByText('Email is required')).toBeInTheDocument()
    expect(screen.getByText('Password is required')).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveFocus()
    expect(sent(fetch, '/api/auth/login')).toHaveLength(0)
  })
})

describe('signing in', () => {
  it('opens the page that was asked for, with the notice and the account in the sidebar', async () => {
    const { user } = start('/tasks?tab=tasks')
    await heading('Sign in')
    await signIn(user)
    expect(await heading('Tasks & Appointments')).toBeInTheDocument()
    expect(at()).toBe('/tasks?tab=tasks')
    expect(screen.getByRole('note')).toHaveTextContent('You can change: Bills, Documents, Subscriptions, Tasks, Appointments, Reminder snoozes, Activity history.')
    expect(screen.getByText('Backend Ravi')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reset demo data' })).not.toBeInTheDocument()
  })

  it('greets with a fixed name and leaves the saved data as it was', async () => {
    const before = everythingSaved()
    const { user } = start('/login')
    await signIn(user)
    expect(await heading(/good .*, Friend/i)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Backend Ravi/ })).not.toBeInTheDocument()
    expect(at()).toBe('/')
    expect(everythingSaved()).toEqual(before)
    expect(JSON.stringify(everythingSaved())).not.toContain(SESSION.token)
  })

  it.each([
    ['a wrong password', () => refused(401, 'INVALID_CREDENTIALS'), 'Email or password is incorrect.'],
    ['too many attempts', () => refused(429, 'TOO_MANY_REQUESTS'), /too many attempts/i],
    ['no server', offline, /could not reach the server/i],
    ['an unexpected failure', () => refused(500, 'INTERNAL_ERROR'), /something went wrong/i],
  ])('explains %s and keeps what was typed', async (_name, reply, message) => {
    const before = everythingSaved()
    const { user } = start('/login', { fetch: backend({ 'POST /api/auth/login': reply }) })
    await signIn(user)
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveValue(USER.email)
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled()
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
    expect(everythingSaved()).toEqual(before)
  })

  it('shows progress and sends once however often it is submitted', async () => {
    let finish
    const slow = () => new Promise((resolve) => (finish = () => resolve(ok({ ...SESSION, user: USER }))))
    const { user, fetch } = start('/login', { fetch: backend({ 'POST /api/auth/login': slow }) })
    await signIn(user)
    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled()
    await user.type(screen.getByLabelText('Password'), '{Enter}')
    expect(sent(fetch, '/api/auth/login')).toHaveLength(1)
    finish()
    expect(await heading(/good/i)).toBeInTheDocument()
  })
})

describe('registering', () => {
  const details = { Name: 'Ravi', Email: USER.email, Password: PASSWORD }
  const submit = (user) => user.click(screen.getByRole('button', { name: 'Create account' }))

  it('needs matching passwords, and never sends the confirmation', async () => {
    const { user, fetch } = start('/register')
    await fillIn(user, { ...details, 'Confirm password': 'something else' })
    await submit(user)
    expect(screen.getByText('The passwords do not match')).toBeInTheDocument()
    expect(sent(fetch, '/api/auth/register')).toHaveLength(0)

    await user.clear(screen.getByLabelText('Confirm password'))
    await fillIn(user, { 'Confirm password': PASSWORD })
    await submit(user)
    expect(await heading(/good/i)).toBeInTheDocument()
    const [[, init]] = sent(fetch, '/api/auth/register')
    expect(JSON.parse(init.body)).toEqual({ name: 'Ravi', email: USER.email, password: PASSWORD })
  })

  it('shows a taken email beside the field', async () => {
    const taken = () => refused(409, 'EMAIL_TAKEN', { fields: { email: 'This email is already registered' } })
    const { user } = start('/register', { fetch: backend({ 'POST /api/auth/register': taken }) })
    await fillIn(user, { ...details, 'Confirm password': PASSWORD })
    await submit(user)
    expect(await screen.findByText('This email is already registered')).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveFocus()
  })

  it('keeps the page to return to when switching between the two screens', async () => {
    const { user } = start('/calendar')
    await user.click(await screen.findByRole('link', { name: 'Create an account' }))
    await fillIn(user, { ...details, 'Confirm password': PASSWORD })
    await submit(user)
    expect(await heading('Calendar')).toBeInTheDocument()
  })
})

describe('a saved session', () => {
  it('opens the app after the check, and the sign-in pages lead to the Dashboard', async () => {
    start('/login', { signedIn: true })
    expect(screen.getByRole('heading', { name: 'Signing you in' })).toBeInTheDocument()
    expect(await heading(/good/i)).toBeInTheDocument()
    expect(at()).toBe('/')
  })

  it('returns to sign-in when refused', async () => {
    start('/bills', { signedIn: true, fetch: backend({ 'GET /api/auth/me': () => refused(401, 'UNAUTHORIZED') }) })
    expect(await heading('Sign in')).toBeInTheDocument()
    expect(screen.getByText(/your session has ended/i)).toBeInTheDocument()
  })

  it('offers retry or a confirmed sign-out while the server cannot be reached', async () => {
    const fetch = backend({ 'GET /api/auth/me': offline, 'POST /api/auth/logout': offline })
    const { user } = start('/bills', { signedIn: true, fetch })
    expect(await heading("Can't reach the server")).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(sent(fetch, '/api/auth/me').length).toBeGreaterThan(1))

    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(sent(fetch, '/api/auth/logout')).toHaveLength(0)

    await confirmSignOut(user)
    expect(await screen.findByText(/may still be active/i)).toBeInTheDocument()
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })
})

describe('signing out', () => {
  it('does nothing when cancelled', async () => {
    const { user, fetch } = start('/bills', { signedIn: true })
    await heading('Bills & Payments')
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(screen.getByRole('dialog')).toHaveTextContent(/all others/)
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(sent(fetch, '/api/auth/logout')).toHaveLength(0)
    expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull()
  })

  it('ends the session, keeps saved data and does not remember the page', async () => {
    const before = everythingSaved()
    const { user } = start('/bills', { signedIn: true })
    await heading('Bills & Payments')
    await confirmSignOut(user)
    expect(await screen.findByText('You have signed out on all devices.')).toBeInTheDocument()
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
    expect(everythingSaved()).toEqual(before)

    await signIn(user)
    expect(await heading(/good/i)).toBeInTheDocument()
    expect(at()).toBe('/')
  })

  it('warns when the server did not confirm it', async () => {
    const fetch = backend({ 'POST /api/auth/logout': () => refused(500, 'INTERNAL_ERROR') })
    const { user } = start('/', { signedIn: true, fetch })
    await heading(/good/i)
    await confirmSignOut(user)
    expect(await screen.findByText(/may still be active/i)).toBeInTheDocument()
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })
})

describe('the page to return to', () => {
  it.each(['/bills', '/search?q=rent'])('accepts %s', (path) => {
    expect(safeReturnPath(path)).toBe(path)
  })

  it.each([undefined, null, 5, 'bills', '//example.com', '/\\example.com', 'https://example.com', '/login', '/Register/?x=1'])(
    'replaces %j with the Dashboard',
    (path) => {
      expect(safeReturnPath(path)).toBe('/')
    }
  )
})

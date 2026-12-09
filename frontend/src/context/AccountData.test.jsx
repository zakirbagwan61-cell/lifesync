// @vitest-environment jsdom
// API mode shows the signed-in account's data, kept in memory, and leaves LocalStorage alone.
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import App from '../App'
import AuthRoot from '../auth/AuthRoot'
import { SESSION_KEY } from '../auth/session'
import { apiAnswers, dataFetch, emptyAnswers, ok, refused, silent } from '../test/apiFixtures'
import { seedStorage, storageFixture } from '../test/fixtures'
import { freezeToday } from '../test/render'
import { AppProvider, useApp } from './AppContext'
import { ConfirmProvider } from './ConfirmContext'
import { ToastProvider } from './ToastContext'

const SESSION = { token: 'test-token', expiresAt: '2099-01-01T00:00:00.000Z' }
const ASHA = { id: 'u1', name: 'Asha Account', email: 'asha@example.test' }
const RAVI = { id: 'u2', name: 'Ravi Account', email: 'ravi@example.test' }
const LISTS = Object.keys(apiAnswers())
const offline = () => Promise.reject(new TypeError('Failed to fetch'))

// `replies` replaces the reply for an address, as in dataFetch.
const backend = ({ answers, replies } = {}) =>
  vi.fn(
    dataFetch({
      answers,
      replies: {
        '/api/auth/me': () => ok({ user: ASHA }),
        '/api/auth/logout': () => ok({ message: 'Signed out on all devices' }),
        '/api/health': () => ok({ status: 'ok', storage: 'memory' }),
        ...replies,
      },
    })
  )

const tree = (fetch, children, route = '/') => (
  <MemoryRouter initialEntries={[route]}>
    <AuthRoot dataSource="api" clientOptions={{ fetch }}>
      <AppProvider>
        <ConfirmProvider>
          <ToastProvider>{children}</ToastProvider>
        </ConfirmProvider>
      </AppProvider>
    </AuthRoot>
  </MemoryRouter>
)

function start(route = '/', { fetch = backend(), strict = false } = {}) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(SESSION))
  const user = userEvent.setup()
  const app = tree(fetch, <App />, route)
  const view = render(strict ? <StrictMode>{app}</StrictMode> : app)
  return { user, fetch, view }
}

const heading = (name) => screen.findByRole('heading', { level: 1, name })
const sent = (fetch, url) => fetch.mock.calls.filter(([address]) => address === url)
const appShown = () => screen.queryByRole('navigation', { name: 'Main navigation' })
const everythingSaved = () => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))
const lookAtTabAgain = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')))

// Browser data that differs from the account's, so it shows if it is ever used.
const browserData = () => {
  seedStorage(
    storageFixture({
      lifesync_bills: [{ ...storageFixture().lifesync_bills[0], id: 'local', title: 'Browser only bill' }],
      lifesync_snoozes: { 'bill-gone': '2020-01-01' }, // expired: the LocalStorage layer would remove it
    })
  )
  localStorage.setItem('lifesync_user', JSON.stringify('Browser Name'))
  localStorage.setItem('lifesync_documents', '{not json') // would be backed up
  localStorage.removeItem('lifesync_tasks') // would be filled with samples
  localStorage.setItem('lifesync-theme', 'light')
}

beforeEach(() => {
  freezeToday()
  browserData()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('showing the account', () => {
  it('shows the account data, greeting the account by name, after the session check', async () => {
    start('/')
    expect(screen.getByRole('heading', { level: 1, name: 'Signing you in' })).toBeInTheDocument()
    expect(await heading(/good .*, Asha Account/i)).toBeInTheDocument()
    expect(screen.queryByText(/Browser Name/)).not.toBeInTheDocument()
    expect(screen.getByRole('note')).toHaveTextContent('You can change: Bills, Documents, Subscriptions, Tasks, Appointments, Reminder snoozes, Activity history.')
  })

  it('shows nothing of the app while the lists are on their way', async () => {
    start('/bills', { fetch: backend({ replies: { '/api/activity': silent } }) })
    expect(await heading('Loading your data')).toBeInTheDocument()
    expect(appShown()).not.toBeInTheDocument()
    expect(screen.queryByText('House rent')).not.toBeInTheDocument()
  })

  it.each([
    ['/bills', 'House rent'],
    ['/documents', 'Passport'],
    ['/subscriptions', 'Netflix'],
    ['/tasks', 'Buy groceries'],
    ['/activity', /Water bill/],
    ['/search?q=rent', 'House rent'],
  ])('uses it at %s', async (route, text) => {
    start(route)
    await screen.findByRole('navigation', { name: 'Main navigation' })
    expect(screen.getAllByText(text, { exact: false }).length).toBeGreaterThan(0)
    expect(screen.queryByText('Browser only bill')).not.toBeInTheDocument()
  })

  it('shows an empty account as empty, without samples', async () => {
    start('/bills', { fetch: backend({ answers: emptyAnswers() }) })
    expect(await screen.findByText('Add a bill to start tracking it.')).toBeInTheDocument()
  })

  it('loads normally when React starts effects twice', async () => {
    start('/bills', { strict: true })
    expect(await heading('Bills & Payments')).toBeInTheDocument()
    expect(screen.getByText('House rent')).toBeInTheDocument()
  })
})

describe('LocalStorage', () => {
  it('is used for the theme and nothing else', async () => {
    const before = everythingSaved()
    const spies = ['getItem', 'setItem', 'removeItem', 'clear'].map((name) => vi.spyOn(Storage.prototype, name))
    const touched = () =>
      spies.flatMap((spy) => spy.mock.calls.filter((_call, i) => spy.mock.contexts[i] === localStorage).map(([key]) => key))

    const { user } = start('/')
    await heading(/good/i)
    // another tab saves something: it must not be picked up
    const newValue = JSON.stringify([{ ...storageFixture().lifesync_bills[0], title: 'From another tab' }])
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'lifesync_bills', newValue, storageArea: localStorage })))
    await user.click(screen.getByRole('link', { name: 'Bills & Payments' }))
    expect(screen.queryByText('From another tab')).not.toBeInTheDocument()

    expect(new Set(touched())).toEqual(new Set(['lifesync-theme']))
    spies.forEach((spy) => spy.mockRestore())
    expect(everythingSaved()).toEqual(before)
  })
})

describe('when loading fails', () => {
  it.each(LISTS)('shows no data at all when %s fails', async (url) => {
    start('/bills', { fetch: backend({ replies: { [url]: () => refused(500, 'INTERNAL_ERROR') } }) })
    expect(await heading("Couldn't load your data")).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(/make sure the server is running/i)
    expect(appShown()).not.toBeInTheDocument()
    expect(screen.queryByText('House rent')).not.toBeInTheDocument()
  })

  it.each([
    ['a wait time', () => refused(429, 'TOO_MANY_REQUESTS', { 'Retry-After': '42' }), /wait about 42 seconds/i],
    ['no wait time', () => refused(429, 'TOO_MANY_REQUESTS'), /wait a moment/i],
    ['unreadable data', () => ok({ bills: [{ id: 'x' }] }), /could not be read/i],
  ])('explains %s', async (_name, reply, message) => {
    start('/', { fetch: backend({ replies: { '/api/bills': reply } }) })
    await heading("Couldn't load your data")
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
  })

  it('loads everything again on Retry', async () => {
    let tries = 0
    const bills = () => (++tries === 1 ? offline() : ok(apiAnswers()['/api/bills']))
    const { user, fetch } = start('/bills', { fetch: backend({ replies: { '/api/bills': bills } }) })
    await heading("Couldn't load your data")
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await heading('Bills & Payments')).toBeInTheDocument()
    for (const url of LISTS) expect(sent(fetch, url), url).toHaveLength(2)
  })

  it('offers a confirmed sign-out', async () => {
    const { user } = start('/', { fetch: backend({ replies: { '/api/tasks': offline } }) })
    await heading("Couldn't load your data")
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out everywhere' }))
    expect(await heading('Sign in')).toBeInTheDocument()
  })

  it('returns to sign-in when the token is refused', async () => {
    start('/', { fetch: backend({ replies: { '/api/documents': () => refused(401, 'UNAUTHORIZED') } }) })
    expect(await heading('Sign in')).toBeInTheDocument()
    expect(screen.getByText(/your session has ended/i)).toBeInTheDocument()
  })
})

describe('cancelling and switching accounts', () => {
  it('cancels the requests when the session ends during loading', async () => {
    let revoked = false
    const replies = {
      ...Object.fromEntries(LISTS.map((url) => [url, silent])),
      '/api/auth/me': () => (revoked ? refused(401, 'UNAUTHORIZED') : ok({ user: ASHA })),
    }
    const { fetch } = start('/', { fetch: backend({ replies }) })
    await heading('Loading your data')
    revoked = true
    await lookAtTabAgain()
    expect(await heading('Sign in')).toBeInTheDocument()
    for (const url of LISTS) expect(sent(fetch, url)[0][1].signal.aborted, url).toBe(true)
  })

  it('cancels the requests when it is removed', async () => {
    const replies = Object.fromEntries(LISTS.map((url) => [url, silent]))
    const { fetch, view } = start('/', { fetch: backend({ replies }) })
    await heading('Loading your data')
    view.unmount()
    for (const url of LISTS) expect(sent(fetch, url)[0][1].signal.aborted, url).toBe(true)
  })

  it('does not load again when the session is rechecked', async () => {
    const { fetch } = start('/bills')
    await heading('Bills & Payments')
    await lookAtTabAgain()
    await waitFor(() => expect(sent(fetch, '/api/auth/me')).toHaveLength(2))
    for (const url of LISTS) expect(sent(fetch, url), url).toHaveLength(1)
  })

  it('shows the next account only its own data', async () => {
    let account = ASHA
    const mine = () => ok(account === ASHA ? apiAnswers()['/api/bills'] : { bills: [] })
    const replies = {
      '/api/bills': mine,
      '/api/auth/me': () => ok({ user: account }),
      '/api/auth/login': () => ok({ ...SESSION, token: 'second-token', user: RAVI }),
    }
    const { user } = start('/bills', { fetch: backend({ replies }) })
    expect(await screen.findByText('House rent')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out everywhere' }))
    await heading('Sign in')

    account = RAVI
    await user.type(screen.getByLabelText('Email'), RAVI.email)
    await user.type(screen.getByLabelText('Password'), 'a test passphrase')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await user.click(await screen.findByRole('link', { name: 'Bills & Payments' }))
    expect(screen.getByText('Add a bill to start tracking it.')).toBeInTheDocument()
    expect(screen.queryByText('House rent')).not.toBeInTheDocument()
  })
})

describe('refreshing when the tab is looked at again', () => {
  const later = (ms) => vi.setSystemTime(Date.now() + ms) // only the date is faked (freezeToday)
  const loads = (fetch) => sent(fetch, '/api/bills').length
  const renamed = (title) => ({ bills: apiAnswers()['/api/bills'].bills.map((b) => (b.id === 'b-rent' ? { ...b, title } : b)) })

  // The bills page, loaded, with `reply.bills` free to change what the next request gets.
  async function loaded(options = {}) {
    const reply = { bills: () => ok(apiAnswers()['/api/bills']) }
    const fetch = backend({ replies: { '/api/bills': (init) => reply.bills(init), ...options.replies } })
    const app = start('/bills', { fetch, strict: options.strict })
    await screen.findByText('House rent')
    // The screen can appear before its effects have run, for example the one that listens for the tab.
    await act(async () => {})
    return { ...app, reply, before: loads(fetch) }
  }

  it('waits until the data is 60 seconds old', async () => {
    const { fetch, reply, before } = await loaded()
    reply.bills = () => ok(renamed('New rent'))

    later(59_999)
    await lookAtTabAgain()
    expect(loads(fetch)).toBe(before)

    later(1)
    await lookAtTabAgain()
    expect(await screen.findByText('New rent')).toBeInTheDocument()
    expect(screen.queryByText('House rent')).not.toBeInTheDocument()
    for (const url of LISTS) expect(sent(fetch, url), url).toHaveLength(2)
  })

  it('does nothing while the tab is hidden', async () => {
    const { fetch, before } = await loaded()
    later(60_000)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await lookAtTabAgain()
    expect(loads(fetch)).toBe(before)
  })

  it.each([
    ['no connection', offline],
    ['a server error', () => refused(500, 'INTERNAL_ERROR')],
    ['too many requests', () => refused(429, 'TOO_MANY_REQUESTS', { 'Retry-After': '5' })],
    ['unreadable data', () => ok({ bills: [{ id: 'x' }] })],
  ])('keeps the data after %s, and waits 60 seconds to try again', async (_name, failure) => {
    const { fetch, reply, before } = await loaded()
    reply.bills = failure
    later(60_000)
    await lookAtTabAgain()
    expect(loads(fetch)).toBe(before + 1)
    expect(screen.getByText('House rent')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    reply.bills = () => ok(renamed('New rent'))
    later(59_999)
    await lookAtTabAgain()
    expect(loads(fetch)).toBe(before + 1)

    later(1)
    await lookAtTabAgain()
    expect(await screen.findByText('New rent')).toBeInTheDocument()
  })

  it.each([
    ['succeeds', () => ok(renamed('New rent'))],
    ['fails', () => refused(500, 'INTERNAL_ERROR')],
  ])('runs one at a time, and counts the 60 seconds from when it %s', async (_name, answer) => {
    const { fetch, reply, before } = await loaded()
    let finish
    reply.bills = () => new Promise((resolve) => (finish = () => resolve(answer())))
    later(60_000)
    await lookAtTabAgain()

    later(120_000) // still running, long after it started
    await lookAtTabAgain()
    expect(loads(fetch)).toBe(before + 1)

    await act(async () => finish())
    reply.bills = () => ok(apiAnswers()['/api/bills'])
    later(59_999)
    await lookAtTabAgain()
    expect(loads(fetch)).toBe(before + 1)

    later(1)
    await lookAtTabAgain()
    expect(loads(fetch)).toBe(before + 2)
  })

  it('keeps the page, tab and filter in use', async () => {
    const { user, reply } = await loaded()
    await user.click(screen.getByRole('tab', { name: 'Payment history' }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by category' }), 'Other')
    reply.bills = () =>
      ok({ bills: apiAnswers()['/api/bills'].bills.map((b) => (b.id === 'b-water' ? { ...b, title: 'New water' } : b)) })

    later(60_000)
    await lookAtTabAgain()
    expect(await screen.findByText('New water')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Payment history' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('combobox', { name: 'Filter by category' })).toHaveValue('Other')
  })

  it('works when React starts effects twice', async () => {
    const { fetch, reply, before } = await loaded({ strict: true })
    reply.bills = () => ok(renamed('New rent'))
    later(60_000)
    await lookAtTabAgain()
    expect(await screen.findByText('New rent')).toBeInTheDocument()
    expect(loads(fetch)).toBe(before + 1)
  })

  it('returns to sign-in when the token is refused', async () => {
    const { reply } = await loaded()
    reply.bills = () => refused(401, 'UNAUTHORIZED')
    later(60_000)
    await lookAtTabAgain()
    expect(await heading('Sign in')).toBeInTheDocument()
    expect(screen.getByText(/your session has ended/i)).toBeInTheDocument()
  })

  it('is cancelled by signing out, and never reaches the next account', async () => {
    let account = ASHA
    const { user, fetch, reply } = await loaded({
      replies: {
        '/api/auth/me': () => ok({ user: account }),
        '/api/auth/login': () => ok({ ...SESSION, token: 'second-token', user: RAVI }),
      },
    })
    let finishLate
    reply.bills = () => new Promise((resolve) => (finishLate = () => resolve(ok(renamed('Late rent')))))
    later(60_000)
    await lookAtTabAgain()
    const { signal } = sent(fetch, '/api/bills').at(-1)[1]

    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out everywhere' }))
    await heading('Sign in')
    expect(signal.aborted).toBe(true)

    account = RAVI
    reply.bills = () => ok({ bills: [] })
    await user.type(screen.getByLabelText('Email'), RAVI.email)
    await user.type(screen.getByLabelText('Password'), 'a test passphrase')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await user.click(await screen.findByRole('link', { name: 'Bills & Payments' }))
    await act(async () => finishLate())
    expect(screen.getByText('Add a bill to start tracking it.')).toBeInTheDocument()
    expect(screen.queryByText('Late rent')).not.toBeInTheDocument()
  })

  it('only reads, and leaves LocalStorage alone', async () => {
    const { fetch } = await loaded()
    const before = everythingSaved()
    const spies = ['getItem', 'setItem', 'removeItem', 'clear'].map((name) => vi.spyOn(Storage.prototype, name))
    later(60_000)
    await lookAtTabAgain()
    await waitFor(() => expect(sent(fetch, '/api/reminders/snoozes')).toHaveLength(2))
    for (const spy of spies) expect(spy.mock.contexts.filter((context) => context === localStorage)).toHaveLength(0)
    spies.forEach((spy) => spy.mockRestore())
    expect(everythingSaved()).toEqual(before)
    for (const [url, init] of fetch.mock.calls) expect(init.method, url).toBe('GET')
  })

  it('does not delay Retry after a failed first load', async () => {
    let tries = 0
    const bills = () => (++tries === 1 ? offline() : ok(apiAnswers()['/api/bills']))
    const { user, fetch } = start('/bills', { fetch: backend({ replies: { '/api/bills': bills } }) })
    await heading("Couldn't load your data")

    later(60_000)
    await lookAtTabAgain() // no automatic retry from this screen
    expect(loads(fetch)).toBe(1)

    await user.click(screen.getByRole('button', { name: 'Retry' })) // no time passes
    expect(await heading('Bills & Payments')).toBeInTheDocument()
    expect(loads(fetch)).toBe(2)
  })

  it('does not happen in LocalStorage mode', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    render(
      <MemoryRouter initialEntries={['/bills']}>
        <AppProvider>
          <ConfirmProvider>
            <ToastProvider>
              <App />
            </ToastProvider>
          </ConfirmProvider>
        </AppProvider>
      </MemoryRouter>
    )
    await heading('Bills & Payments')
    later(60_000)
    await lookAtTabAgain()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('the shared data and actions', () => {
  it('are the same in both modes, and only the actions of the seven writable modules send anything for an account', async () => {
    const local = renderHook(() => useApp(), { wrapper: AppProvider })
    const names = Object.keys(local.result.current).sort()
    local.unmount()
    const before = everythingSaved()

    sessionStorage.setItem(SESSION_KEY, JSON.stringify(SESSION))
    const fetch = backend()
    const { result } = renderHook(() => useApp(), { wrapper: ({ children }) => tree(fetch, children) })
    await waitFor(() => expect(result.current).not.toBeNull())
    expect(Object.keys(result.current).sort()).toEqual(names)

    const data = result.current
    const requests = fetch.mock.calls.length
    act(() => {
      for (const [name, value] of Object.entries(data)) {
        if (typeof value === 'function' && !/Bill|Document|Subscription|Renewal|Task|Appointment|[sS]nooze|Activity/.test(name)) value('b-rent', {})
      }
    })
    expect(result.current.bills).toBe(data.bills)
    expect(fetch.mock.calls).toHaveLength(requests)
    expect(everythingSaved()).toEqual(before)
  })
})

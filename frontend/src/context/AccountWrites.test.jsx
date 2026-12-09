// @vitest-environment jsdom
// The shared write layer of API mode, called directly. The tests choose which modules are switched on.
// What the Bills screens do with it is in pages/billWrites.test.jsx.
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import App from '../App'
import AuthRoot from '../auth/AuthRoot'
import { SESSION_KEY } from '../auth/session'
import useReadOnly, { READ_ONLY_HINT, STALE_HINT } from '../hooks/useReadOnly'
import { apiAnswers, dataFetch, ok, refused, silent } from '../test/apiFixtures'
import { seedStorage, storageFixture } from '../test/fixtures'
import { freezeToday } from '../test/render'
import { AppProvider } from './AppContext'
import { useAccountWrites } from './AccountWrites'
import { ConfirmProvider } from './ConfirmContext'
import { ToastProvider } from './ToastContext'

const writable = vi.hoisted(() => [])
vi.mock('../data/writableModules', async (importActual) => ({
  ...(await importActual()),
  WRITABLE_MODULES: writable,
}))

const SESSION = { token: 'test-token', expiresAt: '2099-01-01T00:00:00.000Z' }
const ASHA = { id: 'u1', name: 'Asha Account', email: 'asha@example.test' }
const RAVI = { id: 'u2', name: 'Ravi Account', email: 'ravi@example.test' }
const LISTS = Object.keys(apiAnswers())
const offline = () => Promise.reject(new TypeError('Failed to fetch'))

const renamed = (title) => ({
  bills: apiAnswers()['/api/bills'].bills.map((b) => (b.id === 'b-rent' ? { ...b, title } : b)),
})

// A reply that is given when the test says so.
function held() {
  let release
  const reply = () => new Promise((resolve) => (release = (response) => resolve(response)))
  return { reply, release: (response) => act(async () => release(response)) }
}

const PATHS = ['/api/bills/b-rent', '/api/bills/b-power', '/api/bills/b-rent/pay', '/api/bills/b-power/pay']

// `server` holds the replies, so a test can change them after the app has loaded.
function makeServer() {
  const server = {
    bills: () => ok(apiAnswers()['/api/bills']),
    change: () => ok({ bill: {} }),
    me: () => ok({ user: ASHA }),
  }
  server.fetch = vi.fn(
    dataFetch({
      replies: {
        '/api/auth/me': () => server.me(),
        '/api/auth/logout': () => ok({ message: 'Signed out on all devices' }),
        '/api/auth/login': () => ok({ ...SESSION, token: 'second-token', user: RAVI }),
        '/api/bills': (init) => (init.method === 'GET' ? server.bills(init) : server.change(init)),
        ...Object.fromEntries(PATHS.map((path) => [path, (init) => server.change(init)])),
      },
    })
  )
  return server
}

let seen // what the probe last saw: { writes, bills, other }
function Probe() {
  seen = {
    writes: useAccountWrites(),
    bills: useReadOnly('bills'),
    other: useReadOnly('snoozes'),
    unknown: useReadOnly('import'),
  }
  return null
}

async function start({ strict = false, modules = ['bills'] } = {}) {
  writable.splice(0, writable.length, ...modules)
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(SESSION))
  const server = makeServer()
  const user = userEvent.setup()
  const app = (
    <MemoryRouter initialEntries={['/bills']}>
      <AuthRoot dataSource="api" clientOptions={{ fetch: server.fetch }}>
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
  const view = render(strict ? <StrictMode>{app}</StrictMode> : app)
  await screen.findByText('House rent')
  // The screen can appear before its effects have run, for example the one that listens for the tab.
  await act(async () => {})
  server.fetch.mockClear()
  return { server, user, view }
}

const PAY = { module: 'bills', key: 'bills:b-rent', method: 'PATCH', path: '/bills/b-rent/pay' }

// Starts a change without waiting for it. `result.outcome` is filled in when it settles.
function begin(change = PAY, writes = seen.writes) {
  const result = {}
  act(() => {
    result.done = writes.write(change).then((outcome) => (result.outcome = outcome))
  })
  return result
}
const save = async (change) => {
  const result = begin(change)
  await act(() => result.done)
  return result.outcome
}

const requests = (server) => server.fetch.mock.calls.map(([url, init]) => `${init.method} ${url}`)
const changesSent = (server) => requests(server).filter((r) => !r.startsWith('GET '))
const listsLoaded = (server, url = '/api/bills') => requests(server).filter((r) => r === `GET ${url}`).length
const everythingSaved = () => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))
const lookAtTabAgain = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')))
const later = (ms) => vi.setSystemTime(Date.now() + ms)
const banner = () => screen.queryByRole('alert')

beforeEach(() => {
  freezeToday()
  seedStorage(storageFixture())
  localStorage.setItem('lifesync-theme', 'light')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('as shipped', () => {
  it('can change the five record modules, reminder snoozes and the activity history', async () => {
    const actual = await vi.importActual('../data/writableModules')
    expect(actual.WRITABLE_MODULES).toEqual([
      'bills',
      'documents',
      'subscriptions',
      'tasks',
      'appointments',
      'snoozes',
      'activity',
    ])
  })
})

describe('with no module switched on', () => {

  it('sends nothing, and keeps the read-only notice and locks', async () => {
    const { server } = await start({ modules: [] })
    await expect(save()).resolves.toMatchObject({ status: 'failed' })
    expect(server.fetch).not.toHaveBeenCalled()
    expect(seen.bills.lockProps).toEqual({ disabled: true, title: READ_ONLY_HINT })
    expect(screen.getByRole('note')).toHaveTextContent(
      "Read-only: showing your account's data. Data saved in this browser is not shown or changed."
    )
    expect(screen.getByRole('button', { name: 'Edit House rent' })).toBeDisabled()
  })
})

describe('with a module switched on', () => {
  it('names it in the notice and unlocks only that module', async () => {
    await start()
    expect(screen.getByRole('note')).toHaveTextContent(
      "Showing your account's data. You can change: Bills. Reset demo data is not available here. Data saved in this browser is not shown or changed."
    )
    expect(seen.bills).toEqual({ readOnly: false, lockProps: {} })
    expect(seen.other.readOnly).toBe(true)
  })

  it.each([false, true])('sends the change once, then loads every list again (strict mode: %s)', async (strict) => {
    const { server } = await start({ strict })
    server.change = () => ok({ bill: { id: 'b-rent' } })
    server.bills = () => ok(renamed('Paid rent'))

    await expect(save()).resolves.toEqual({ status: 'saved', answer: { bill: { id: 'b-rent' } }, stale: false })
    expect(changesSent(server)).toEqual(['PATCH /api/bills/b-rent/pay'])
    for (const url of LISTS) expect(listsLoaded(server, url), url).toBe(1)
    expect(screen.getByText('Paid rent')).toBeInTheDocument()
    expect(banner()).not.toBeInTheDocument()
  })

  it('refuses a module that is not switched on', async () => {
    const { server } = await start()
    await expect(save({ ...PAY, module: 'snoozes' })).resolves.toMatchObject({ status: 'failed' })
    expect(server.fetch).not.toHaveBeenCalled()
  })

  it('edits by sending only the changed fields', async () => {
    const { server } = await start()
    const before = { id: 'b-rent', title: 'House rent', amount: 15000, recurring: true }
    await act(() =>
      seen.writes.edit({
        module: 'bills',
        key: 'bills:b-rent',
        path: '/bills/b-rent',
        before,
        values: { title: 'House rent', amount: 16000, recurring: true },
      })
    )
    const [, init] = server.fetch.mock.calls[0]
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toEqual({ amount: 16000 })
  })

  it('sends nothing for an edit that changes nothing', async () => {
    const { server } = await start()
    const values = { title: 'House rent' }
    let outcome
    await act(async () => {
      outcome = await seen.writes.edit({ module: 'bills', key: 'bills:b-rent', path: '/bills/b-rent', before: values, values })
    })
    expect(outcome).toMatchObject({ status: 'saved', unchanged: true })
    expect(server.fetch).not.toHaveBeenCalled()
  })

  // The one approved use of LocalStorage in API mode is saving the theme. The app does that in an
  // effect just after it appears, which may run before the save or only during it. So the spies are in
  // place before the app starts, and that one call is expected by name.
  it('leaves LocalStorage alone, apart from saving the theme', async () => {
    const before = everythingSaved()
    const spies = ['getItem', 'setItem', 'removeItem', 'clear', 'key'].map((name) => [name, vi.spyOn(Storage.prototype, name)])
    const used = () =>
      spies.flatMap(([name, spy]) =>
        spy.mock.calls.filter((_call, i) => spy.mock.contexts[i] === localStorage).map((args) => [name, ...args])
      )

    await start()
    await save()

    expect(used()).toEqual([['setItem', 'lifesync-theme', 'light']])
    spies.forEach(([, spy]) => spy.mockRestore())
    expect(everythingSaved()).toEqual(before)
  })
})

describe('repeated and overlapping changes', () => {
  it('ignores a second change to an item that is still saving', async () => {
    const { server } = await start()
    const answer = held()
    server.change = answer.reply
    const first = begin()
    expect(seen.writes.isSaving('bills:b-rent')).toBe(true)

    await expect(save()).resolves.toEqual({ status: 'ignored' })
    expect(changesSent(server)).toHaveLength(1)

    await answer.release(ok({}))
    await act(() => first.done)
    expect(seen.writes.isSaving('bills:b-rent')).toBe(false)
    server.change = () => ok({})
    await save() // free again
    expect(changesSent(server)).toHaveLength(2)
  })

  it('never shows an older load over a newer one', async () => {
    const { server } = await start()
    const slow = held()
    server.bills = slow.reply
    const first = begin()
    await act(async () => {})
    expect(listsLoaded(server)).toBe(1) // the first change's load is waiting

    server.bills = () => ok(renamed('Newest rent'))
    const second = begin({ ...PAY, key: 'bills:b-power', path: '/bills/b-power/pay' })
    await act(() => second.done)
    // The old request answers late, although it was cancelled (the real fetch would reject at once).
    await slow.release(ok(renamed('Old rent')))
    await act(() => first.done)

    expect(screen.getByText('Newest rent')).toBeInTheDocument()
    expect(screen.queryByText('Old rent')).not.toBeInTheDocument()
    expect(first.outcome).toMatchObject({ status: 'saved', stale: false })
    expect(second.outcome).toMatchObject({ status: 'saved', stale: false })
  })

  it('cancels a refresh that began before the change was saved', async () => {
    const { server } = await start()
    const slow = held()
    server.bills = slow.reply
    later(60_000)
    await lookAtTabAgain()
    const { signal } = server.fetch.mock.calls.find(([url]) => url === '/api/bills')[1]

    server.bills = () => ok(renamed('After the change'))
    await save()
    expect(signal.aborted).toBe(true)
    await slow.release(ok(renamed('Before the change')))
    expect(screen.getByText('After the change')).toBeInTheDocument()
  })

  it('does not refresh while a change is on its way', async () => {
    const { server } = await start()
    const answer = held()
    server.change = answer.reply
    const result = begin()
    later(60_000)
    await lookAtTabAgain()
    expect(listsLoaded(server)).toBe(0)
    await answer.release(ok({}))
    await act(() => result.done)
    expect(listsLoaded(server)).toBe(1)
  })
})

describe('when the data cannot be loaded after a save', () => {
  async function savedButStale() {
    const app = await start()
    app.server.bills = offline
    const outcome = await save()
    return { ...app, outcome }
  }

  it('says the change was saved, offers Retry and locks changes', async () => {
    const { server, outcome } = await savedButStale()
    expect(outcome).toMatchObject({ status: 'saved', stale: true })
    expect(banner()).toHaveTextContent('Your change was saved, but the latest data could not be loaded.')
    expect(banner()).toHaveTextContent('Changes are locked until it loads.')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.getByText('House rent')).toBeInTheDocument() // the old data stays
    expect(seen.bills.lockProps).toEqual({ disabled: true, title: STALE_HINT })

    await expect(save()).resolves.toMatchObject({ status: 'failed', message: expect.stringMatching(/locked/) })
    expect(changesSent(server)).toHaveLength(1)
  })

  it('unlocks when Retry loads the data, without sending the change again', async () => {
    const { server, user } = await savedButStale()
    await user.click(screen.getByRole('button', { name: 'Retry' })) // still offline
    expect(banner()).toBeInTheDocument()

    server.bills = () => ok(renamed('Loaded rent'))
    await user.click(screen.getByRole('button', { name: 'Retry' })) // no waiting
    expect(await screen.findByText('Loaded rent')).toBeInTheDocument()
    expect(banner()).not.toBeInTheDocument()
    expect(seen.bills.readOnly).toBe(false)
    expect(changesSent(server)).toHaveLength(1)
  })

  it('also unlocks when the tab refresh succeeds', async () => {
    const { server } = await savedButStale()
    server.bills = () => ok(apiAnswers()['/api/bills'])
    later(60_000)
    await lookAtTabAgain()
    expect(banner()).not.toBeInTheDocument()
    expect(seen.bills.readOnly).toBe(false)
  })

  it('repeats the wait the server asks for', async () => {
    const { server } = await start()
    server.bills = () => refused(429, 'TOO_MANY_REQUESTS', { 'Retry-After': '30' })
    await save()
    expect(banner()).toHaveTextContent('Wait about 30 seconds')
  })
})

describe('when a change fails', () => {
  it.each([
    [404, 'BILL_NOT_FOUND', 1],
    [409, 'BILL_ALREADY_PAID', 1],
    [400, 'VALIDATION_ERROR', 0],
    [429, 'TOO_MANY_REQUESTS', 0],
    [500, 'INTERNAL_ERROR', 1],
  ])('after %i %s sends it once and loads the lists %i time(s)', async (status, code, loads) => {
    const { server } = await start()
    server.change = () => refused(status, code)
    await expect(save()).resolves.toMatchObject({ status: 'failed' })
    expect(changesSent(server)).toHaveLength(1)
    expect(listsLoaded(server)).toBe(loads)
    expect(banner()).not.toBeInTheDocument()
    expect(seen.bills.readOnly).toBe(false)
  })

  it.each([
    ['refused', () => refused(409, 'BILL_ALREADY_PAID'), 'Your change was not saved'],
    ['not confirmed', offline, 'may or may not have been saved'],
  ])('is honest when it was %s and the load fails too', async (_name, change, text) => {
    const { server } = await start()
    server.change = change
    server.bills = offline
    await save()
    expect(banner()).toHaveTextContent(text)
    expect(seen.bills.readOnly).toBe(true)
  })

  it('returns to sign-in when the token is refused', async () => {
    const { server } = await start()
    server.change = () => refused(401, 'UNAUTHORIZED')
    await expect(save()).resolves.toEqual({ status: 'ignored' })
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
    expect(listsLoaded(server)).toBe(0)
  })
})

describe('signing out and switching accounts', () => {
  const signOut = async (user) => {
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out everywhere' }))
    await screen.findByRole('heading', { level: 1, name: 'Sign in' })
  }

  it('cancels a change on its way and ignores its answer', async () => {
    const { server, user } = await start()
    server.change = silent
    const result = begin()
    const { signal } = server.fetch.mock.calls[0][1]

    await signOut(user)
    await act(() => result.done)
    expect(signal.aborted).toBe(true)
    expect(result.outcome).toEqual({ status: 'ignored' })
    expect(listsLoaded(server)).toBe(0)
  })

  it('never sends a change of one account with the next one signed in', async () => {
    const { server, user } = await start()
    const ashasWrites = seen.writes // as an Undo button kept from before would
    await signOut(user)
    server.me = () => ok({ user: RAVI })
    await user.type(screen.getByLabelText('Email'), RAVI.email)
    await user.type(screen.getByLabelText('Password'), 'a test passphrase')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('navigation', { name: 'Main navigation' })
    server.fetch.mockClear()

    const result = begin(PAY, ashasWrites)
    await act(() => result.done)
    expect(result.outcome).toEqual({ status: 'ignored' })
    expect(server.fetch).not.toHaveBeenCalled()
  })

  it('does not carry a stale lock to the next sign-in', async () => {
    const { server, user } = await start()
    server.bills = offline
    await save()
    await signOut(user)
    server.bills = () => ok(apiAnswers()['/api/bills'])
    await user.type(screen.getByLabelText('Email'), ASHA.email)
    await user.type(screen.getByLabelText('Password'), 'a test passphrase')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('navigation', { name: 'Main navigation' })
    expect(banner()).not.toBeInTheDocument()
    expect(seen.bills.readOnly).toBe(false)
  })
})

describe('edits that were not confirmed', () => {
  const BEFORE = { title: 'House rent', amount: 15000 }
  const edit = (values, key = 'bills:b-rent') =>
    act(() => seen.writes.edit({ module: 'bills', key, path: `/bills/${key.split(':')[1]}`, before: BEFORE, values }))
  const bodies = (server) =>
    server.fetch.mock.calls.filter(([, init]) => init.method === 'PATCH').map(([, init]) => JSON.parse(init.body))

  it('sends the field again when it is changed back to what the form opened with', async () => {
    const { server } = await start()
    server.change = offline
    await expect(edit({ ...BEFORE, amount: 16000 })).resolves.toMatchObject({ status: 'failed' })
    server.change = () => ok({ bill: {} })
    await expect(edit({ ...BEFORE })).resolves.toMatchObject({ status: 'saved' })
    expect(bodies(server)).toEqual([{ amount: 16000 }, { amount: 15000 }])
  })

  it('sends the same value again, so an unconfirmed save is not left unsaved', async () => {
    const { server } = await start()
    server.change = () => refused(500, 'INTERNAL_ERROR')
    await edit({ ...BEFORE, amount: 16000 })
    server.change = () => ok({ bill: {} })
    await edit({ ...BEFORE, amount: 16000 })
    expect(bodies(server)).toEqual([{ amount: 16000 }, { amount: 16000 }])
  })

  it('forgets the fields once an edit of the item is confirmed', async () => {
    const { server } = await start()
    server.change = offline
    await edit({ ...BEFORE, amount: 16000 })
    server.change = () => ok({ bill: {} })
    await edit({ ...BEFORE })
    await expect(edit({ ...BEFORE })).resolves.toMatchObject({ status: 'saved', unchanged: true })
    expect(bodies(server)).toHaveLength(2)
  })

  it('keeps them through a refused edit, which says nothing about the unconfirmed one', async () => {
    const { server } = await start()
    server.change = offline
    await edit({ ...BEFORE, amount: 16000 })
    server.change = () => refused(400, 'VALIDATION_ERROR')
    await edit({ ...BEFORE })
    server.change = () => ok({ bill: {} })
    await edit({ ...BEFORE })
    expect(bodies(server)).toEqual([{ amount: 16000 }, { amount: 15000 }, { amount: 15000 }])
  })

  it('does not remember a refused edit, or another item', async () => {
    const { server } = await start()
    server.change = () => refused(409, 'BILL_ALREADY_PAID')
    await edit({ ...BEFORE, amount: 16000 })
    server.change = offline
    await edit({ ...BEFORE, amount: 17000 }, 'bills:b-power')
    server.change = () => ok({ bill: {} })
    await expect(edit({ ...BEFORE })).resolves.toMatchObject({ unchanged: true })
    await expect(edit({ ...BEFORE }, 'bills:b-power')).resolves.toMatchObject({ status: 'saved' })
    expect(bodies(server).at(-1)).toEqual({ amount: 15000 })
  })

  it('forgets everything when the account signs out and another signs in', async () => {
    const { server, user } = await start()
    server.change = offline
    await edit({ ...BEFORE, amount: 16000 })
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out everywhere' }))
    await screen.findByRole('heading', { level: 1, name: 'Sign in' })
    server.me = () => ok({ user: RAVI })
    await user.type(screen.getByLabelText('Email'), RAVI.email)
    await user.type(screen.getByLabelText('Password'), 'a test passphrase')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('navigation', { name: 'Main navigation' })
    server.fetch.mockClear()
    await expect(edit({ ...BEFORE })).resolves.toMatchObject({ status: 'saved', unchanged: true })
    expect(server.fetch).not.toHaveBeenCalled()
  })
})

describe('a module that is not approved', () => {
  it('stays locked and is refused even when every approved module is switched on', async () => {
    const { server } = await start({ modules: ['bills', 'documents', 'subscriptions', 'tasks', 'appointments', 'snoozes', 'activity'] })
    expect(seen.unknown).toMatchObject({ readOnly: true, lockProps: { disabled: true, title: READ_ONLY_HINT } })
    await expect(save({ ...PAY, module: 'import' })).resolves.toMatchObject({ status: 'failed' })
    expect(server.fetch).not.toHaveBeenCalled()
  })
})

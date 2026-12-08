// @vitest-environment jsdom
// API mode: changing bills from the screens, against a small stand-in backend that keeps its bills.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import App from '../App'
import AuthRoot from '../auth/AuthRoot'
import { SESSION_KEY } from '../auth/session'
import { AppProvider } from '../context/AppContext'
import { ConfirmProvider } from '../context/ConfirmContext'
import { ToastProvider } from '../context/ToastContext'
import { apiAnswers, ok, refused, silent } from '../test/apiFixtures'
import { seedStorage, storageFixture } from '../test/fixtures'
import { freezeToday } from '../test/render'

const SESSION = { token: 'test-token', expiresAt: '2099-01-01T00:00:00.000Z' }
const USER = { id: 'u1', name: 'Asha Account', email: 'asha@example.test' }
const OTHER = { id: 'u2', name: 'Ravi Account', email: 'ravi@example.test' }
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
const offline = () => Promise.reject(new TypeError('Failed to fetch'))

// `server.next['METHOD /url']` replaces the reply to one kind of request.
function makeServer() {
  const answers = apiAnswers()
  const server = { bills: answers['/api/bills'].bills, next: {}, account: USER }
  const find = (id) => server.bills.find((b) => b.id === id)
  const change = (id, changes) => {
    server.bills = server.bills.map((b) => (b.id === id ? { ...b, ...changes } : b))
    return ok({ bill: find(id) })
  }
  const handle = (method, url, body, init) => {
    const special = server.next[`${method} ${url}`]
    if (special) return special(init)
    if (url === '/api/auth/me') return ok({ user: server.account })
    if (url === '/api/auth/logout') return ok({})
    if (url === '/api/auth/login') return ok({ ...SESSION, token: 'second-token', user: OTHER })
    if (method === 'GET') return ok(url === '/api/bills' ? { bills: server.bills } : answers[url])
    if (method === 'POST' && url === '/api/bills') {
      server.bills = [...server.bills, { ...body, id: 'b-new', status: 'pending', paidAt: null }]
      return ok({ bill: find('b-new') })
    }
    const [, id, action] = url.match(/^\/api\/bills\/([^/]+)(?:\/(pay|reopen))?$/)
    if (method === 'DELETE') {
      server.bills = server.bills.filter((b) => b.id !== id)
      return ok({ deletedBillId: id })
    }
    if (action === 'pay') return change(id, { status: 'paid', paidAt: '2026-11-24' })
    if (action === 'reopen') return change(id, { status: 'pending', paidAt: null })
    return change(id, body)
  }
  server.fetch = vi.fn(async (url, init) => handle(init.method, url, init.body && JSON.parse(init.body), init))
  return server
}

// A reply that is given when the test says so.
function held() {
  let release
  const reply = () => new Promise((resolve) => (release = resolve))
  return { reply, release: (response) => act(async () => release(response)) }
}

let go
function Probe() {
  go = useNavigate()
  return <div data-testid="location">{useLocation().pathname}</div>
}

async function start(route = '/bills', { clientOptions } = {}) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(SESSION))
  const server = makeServer()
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
  server.fetch.mockClear()
  return { server, user }
}

// The changes sent, as ['METHOD /url', body].
const sent = (server) =>
  server.fetch.mock.calls
    .filter(([, init]) => init.method !== 'GET')
    .map(([url, init]) => [`${init.method} ${url}`, init.body && JSON.parse(init.body)])
const sentPaths = (server) => sent(server).map(([request]) => request)

const button = (name) => screen.getByRole('button', { name })
const dialog = () => screen.getByRole('dialog')
const noDialog = () => expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
const rowTitle = (title) => screen.queryByText(title, { selector: 'td strong' })
const toast = () => document.querySelector('.toast')
const toastSays = (text) => waitFor(() => expect(toast()).toHaveTextContent(text))
const noUndo = () => expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
const field = (label) => within(dialog()).getByLabelText(label)
const everythingSaved = () => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))

const NEW_BILL = { title: 'Gas cylinder', category: 'Other', amount: 950.5, dueDate: '2026-12-02', recurring: false }

async function fillNewBill(user) {
  await user.type(field(/Bill name/), '  Gas cylinder  ')
  await user.selectOptions(field(/Category/), 'Other')
  await user.type(field(/Amount/), '950.50')
  fireEvent.change(field(/Due date/), { target: { value: '2026-12-02' } })
}
const submitNewBill = (user) => user.click(within(dialog()).getByRole('button', { name: 'Add bill' }))
const saveChanges = (user) => user.click(within(dialog()).getByRole('button', { name: 'Save changes' }))
const confirmWith = (user, name) => user.click(within(dialog()).getByRole('button', { name }))

async function signOut(user) {
  await user.click(button('Sign out'))
  await confirmWith(user, 'Sign out everywhere')
  await screen.findByRole('heading', { level: 1, name: 'Sign in' })
}

let storageBefore
beforeEach(() => {
  freezeToday()
  seedStorage(storageFixture())
  localStorage.setItem('lifesync-theme', 'light')
  storageBefore = everythingSaved()
})

// Nothing done in API mode may touch the data saved in the browser.
afterEach(() => {
  expect(everythingSaved()).toEqual(storageBefore)
  vi.useRealTimers()
})

describe('adding and editing', () => {
  it('sends the new bill once, and closes only when it is saved', async () => {
    const { server, user } = await start()
    const answer = held()
    server.next['POST /api/bills'] = answer.reply
    await user.click(button('Add bill'))
    await fillNewBill(user)
    const submit = within(dialog()).getByRole('button', { name: 'Add bill' })
    await user.click(submit)
    await user.click(submit)
    await user.keyboard('{Escape}')
    expect(submit).toHaveTextContent('Saving…')
    expect(sent(server)).toEqual([['POST /api/bills', NEW_BILL]])

    server.bills = [...server.bills, { ...NEW_BILL, id: 'b-gas', status: 'pending', paidAt: null }]
    await answer.release(ok({ bill: {} }))
    await waitFor(noDialog)
    expect(rowTitle('Gas cylinder')).toBeInTheDocument()
  })

  it('shows a field error from the server beside the field and keeps what was typed', async () => {
    const { server, user } = await start()
    const error = { code: 'VALIDATION_ERROR', message: 'x', fields: { title: 'Bill name is not allowed' } }
    server.next['POST /api/bills'] = () => new Response(JSON.stringify({ success: false, error }), { status: 400 })
    await user.click(button('Add bill'))
    await fillNewBill(user)
    await submitNewBill(user)
    expect(await within(dialog()).findByText('Bill name is not allowed')).toBeInTheDocument()
    expect(field(/Bill name/)).toHaveFocus()
    expect(field(/Amount/)).toHaveValue(950.5)
  })

  it('sends only what was changed in the form, even after newer data has arrived', async () => {
    const { server, user } = await start()
    await user.click(button('Edit House rent'))
    // Changed on another device while the form is open, then loaded by the tab refresh.
    server.bills = server.bills.map((b) => (b.id === 'b-rent' ? { ...b, title: 'Flat rent' } : b))
    vi.setSystemTime(Date.now() + 60_000)
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(rowTitle('Flat rent')).toBeInTheDocument())

    await user.clear(field(/Amount/))
    await user.type(field(/Amount/), '16000')
    await saveChanges(user)
    await waitFor(noDialog)
    expect(sent(server)).toEqual([['PATCH /api/bills/b-rent', { amount: 16000 }]])
  })

  it('sends nothing when nothing was changed', async () => {
    const { server, user } = await start()
    await user.click(button('Edit House rent'))
    await saveChanges(user)
    await waitFor(noDialog)
    expect(sent(server)).toEqual([])
  })

  it('keeps the form open when the bill no longer exists', async () => {
    const { server, user } = await start()
    server.next['PATCH /api/bills/b-rent'] = () => refused(404, 'BILL_NOT_FOUND')
    await user.click(button('Edit House rent'))
    await user.type(field(/Bill name/), ' 2')
    await saveChanges(user)
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('That item no longer exists.')
  })

  it('says in a message that a save failed after the user has left the page', async () => {
    const { server, user } = await start()
    const answer = held()
    server.next['POST /api/bills'] = answer.reply
    await user.click(button('Add bill'))
    await fillNewBill(user)
    await submitNewBill(user)
    act(() => go('/documents')) // as the browser's Back button would
    expect(button('Quick Add')).toHaveAttribute('aria-disabled', 'true') // a second new bill waits
    await answer.release(refused(409, 'RECORD_LIMIT_REACHED'))
    await toastSays('"Gas cylinder": Not saved. Your account has reached its record limit.')
  })
})

describe('paying', () => {
  it('saves the time zone, then pays, and Undo reopens', async () => {
    const { server, user } = await start()
    await user.click(button('Mark House rent as paid'))
    await toastSays('"House rent" marked as paid')
    expect(sent(server)).toEqual([
      ['PATCH /api/auth/me', { timeZone: ZONE }],
      ['PATCH /api/bills/b-rent/pay', undefined],
    ])
    expect(rowTitle('House rent')).not.toBeInTheDocument()

    await user.click(button('Undo'))
    await waitFor(() => expect(rowTitle('House rent')).toBeInTheDocument())
    expect(sentPaths(server).at(-1)).toBe('PATCH /api/bills/b-rent/reopen')
  })

  it('still undoes after the user has moved to another page', async () => {
    const { server, user } = await start()
    await user.click(button('Mark House rent as paid'))
    await toastSays('marked as paid')
    act(() => go('/documents'))
    await user.click(button('Undo'))
    await waitFor(() => expect(sentPaths(server).at(-1)).toBe('PATCH /api/bills/b-rent/reopen'))
  })

  it('sends one payment for repeated clicks, and holds the other actions of that bill', async () => {
    const { server, user } = await start()
    const answer = held()
    server.next['PATCH /api/bills/b-rent/pay'] = answer.reply
    const payButton = button('Mark House rent as paid')
    await user.click(payButton)
    await user.click(payButton)
    expect(payButton).toHaveAttribute('aria-disabled', 'true')
    expect(payButton).toHaveFocus()
    expect(toast()).toBeNull() // nothing is claimed before the server answers
    await user.click(button('Edit House rent'))
    await user.click(button('Delete House rent'))
    noDialog()
    expect(button('Edit Electricity bill')).not.toHaveAttribute('aria-disabled')
    await answer.release(ok({}))
    expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', 'PATCH /api/bills/b-rent/pay'])
  })

  it.each([
    [404, 'BILL_NOT_FOUND', undefined, 'That item no longer exists.'],
    [409, 'BILL_ALREADY_PAID', undefined, 'may have been changed elsewhere.'],
    [409, 'RECORD_LIMIT_REACHED', undefined, 'reached its record limit.'],
    [429, 'TOO_MANY_REQUESTS', { 'Retry-After': '20' }, 'Wait about 20 seconds'],
    [500, 'INTERNAL_ERROR', undefined, 'may or may not have been saved.'],
  ])('after %i %s says so, without Undo or a second attempt', async (status, code, headers, text) => {
    const { server, user } = await start()
    server.next['PATCH /api/bills/b-rent/pay'] = () => refused(status, code, headers)
    await user.click(button('Mark House rent as paid'))
    await toastSays(text)
    expect(toast()).toHaveTextContent('"House rent":')
    noUndo()
    expect(sentPaths(server).filter((r) => r.endsWith('/pay'))).toHaveLength(1)
  })

  it('does not claim success when the server takes too long', async () => {
    const { server, user } = await start('/bills', { clientOptions: { timeoutMs: 50 } })
    server.next['PATCH /api/bills/b-rent/pay'] = silent
    await user.click(button('Mark House rent as paid'))
    await toastSays('may or may not have been saved.')
  })

  it('offers no Undo when the data cannot be loaded again', async () => {
    const { server, user } = await start()
    server.next['GET /api/bills'] = offline
    await user.click(button('Mark House rent as paid'))
    await toastSays('"House rent" marked as paid')
    noUndo()
    expect(screen.getByRole('alert')).toHaveTextContent('Your change was saved')
    expect(button('Mark Electricity bill as paid')).toBeDisabled()
  })

  it.each([
    ['cannot be sent', offline, 'Not saved. The server could not be reached'],
    ['is rate limited', () => refused(429, 'TOO_MANY_REQUESTS', { 'Retry-After': '5' }), 'Wait about 5 seconds'],
  ])('does not pay when the time zone %s', async (_name, reply, text) => {
    const { server, user } = await start()
    server.next['PATCH /api/auth/me'] = reply
    await user.click(button('Mark House rent as paid'))
    await toastSays(text)
    expect(sentPaths(server)).toEqual(['PATCH /api/auth/me'])
    expect(button('Mark House rent as paid')).not.toHaveAttribute('aria-disabled')
  })

  it('still pays when the server does not know the zone name', async () => {
    const { server, user } = await start()
    server.next['PATCH /api/auth/me'] = () => refused(400, 'VALIDATION_ERROR')
    await user.click(button('Mark House rent as paid'))
    await toastSays('marked as paid')
  })

  it('returns to sign-in when the token is refused at the time zone step', async () => {
    const { server, user } = await start()
    server.next['PATCH /api/auth/me'] = () => refused(401, 'UNAUTHORIZED')
    await user.click(button('Mark House rent as paid'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
    expect(sentPaths(server)).toEqual(['PATCH /api/auth/me'])
  })

  it.each([
    ['the time zone step', 'PATCH /api/auth/me'],
    ['the payment', 'PATCH /api/bills/b-rent/pay'],
  ])('sends nothing more after signing out during %s', async (_name, request) => {
    const { server, user } = await start()
    server.next[request] = silent
    await user.click(button('Mark House rent as paid'))
    const [, init] = server.fetch.mock.calls.at(-1)
    await signOut(user)
    expect(init.signal.aborted).toBe(true)
    expect(sentPaths(server).at(-1)).toBe('POST /api/auth/logout')
    expect(toast()).toBeNull()
  })

  // Signing out waits for the server. The app is still on screen then, but nothing more may be saved.
  async function startSlowSignOut(server, user) {
    const logout = held()
    server.next['POST /api/auth/logout'] = logout.reply
    await user.click(button('Sign out'))
    await confirmWith(user, 'Sign out everywhere')
    return async () => {
      await logout.release(ok({}))
      await screen.findByRole('heading', { level: 1, name: 'Sign in' })
    }
  }

  it('does not send a payment that was waiting when sign-out began', async () => {
    const { server, user } = await start()
    const zone = held()
    server.next['PATCH /api/auth/me'] = zone.reply
    await user.click(button('Mark House rent as paid'))
    const finishSignOut = await startSlowSignOut(server, user)
    await zone.release(ok({ user: USER }))
    expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', 'POST /api/auth/logout'])
    expect(toast()).toBeNull()
    await finishSignOut()
    expect(sentPaths(server)).toHaveLength(2)
  })

  it('does not send a payment clicked after sign-out began', async () => {
    const { server, user } = await start()
    const finishSignOut = await startSlowSignOut(server, user)
    await user.click(button('Mark House rent as paid'))
    expect(sentPaths(server)).toEqual(['POST /api/auth/logout'])
    expect(toast()).toBeNull()
    await finishSignOut()
    expect(sentPaths(server)).toEqual(['POST /api/auth/logout'])
  })

  it('does not leave an Undo button for the next account', async () => {
    const { server, user } = await start()
    await user.click(button('Mark House rent as paid'))
    await toastSays('marked as paid')
    await signOut(user)
    expect(toast()).toBeNull()
    server.account = OTHER
    await user.type(screen.getByLabelText('Email'), OTHER.email)
    await user.type(screen.getByLabelText('Password'), 'a test passphrase')
    await user.click(button('Sign in'))
    await screen.findByRole('navigation', { name: 'Main navigation' })
    expect(toast()).toBeNull()

    // The earlier sign-out does not block the next account, which pays with its own token.
    await user.click(screen.getByRole('link', { name: /Bills/ }))
    server.fetch.mockClear()
    await user.click(button('Mark Electricity bill as paid'))
    await toastSays('marked as paid')
    const tokens = server.fetch.mock.calls.map(([, init]) => init.headers.Authorization)
    expect(new Set(tokens)).toEqual(new Set(['Bearer second-token']))
  })

  it.each([
    ['the Dashboard', '/', 'Mark paid: Electricity bill'],
    ['Reminders', '/reminders', 'Mark paid'],
  ])('works from %s, with Undo', async (_name, route, name) => {
    const { server, user } = await start(route)
    await user.click(screen.getAllByRole('button', { name })[0])
    await toastSays('marked as paid')
    const [, paid] = sentPaths(server)
    expect(paid).toMatch(/^PATCH \/api\/bills\/[^/]+\/pay$/)
    await user.click(button('Undo'))
    await waitFor(() => expect(sentPaths(server).at(-1)).toBe(paid.replace(/pay$/, 'reopen')))
  })
})

describe('reopening and deleting', () => {
  const openHistory = (user) => user.click(screen.getByRole('tab', { name: /Payment history/ }))

  it('reopens a paid bill after asking', async () => {
    const { server, user } = await start()
    await openHistory(user)
    await user.click(button('Reopen Water bill'))
    expect(sent(server)).toEqual([])
    await confirmWith(user, 'Reopen')
    expect(await screen.findByText('No payments yet')).toBeInTheDocument()
    expect(sentPaths(server)).toEqual(['PATCH /api/bills/b-water/reopen'])
  })

  it('says when the bill is not paid any more', async () => {
    const { server, user } = await start()
    server.next['PATCH /api/bills/b-water/reopen'] = () => refused(409, 'BILL_NOT_PAID')
    await openHistory(user)
    await user.click(button('Reopen Water bill'))
    await confirmWith(user, 'Reopen')
    await toastSays('"Water bill": Not saved.')
  })

  it('deletes after asking, and moves the focus to the heading', async () => {
    const { server, user } = await start()
    await user.click(button('Delete House rent'))
    await confirmWith(user, 'Delete')
    await waitFor(() => expect(rowTitle('House rent')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
    expect(sentPaths(server)).toEqual(['DELETE /api/bills/b-rent'])
    noUndo()
  })

  it('keeps the bill when it could not be deleted', async () => {
    const { server, user } = await start()
    server.next['DELETE /api/bills/b-rent'] = () => refused(429, 'TOO_MANY_REQUESTS')
    await user.click(button('Delete House rent'))
    await confirmWith(user, 'Delete')
    await toastSays('"House rent": Not saved. Too many requests.')
    expect(rowTitle('House rent')).toBeInTheDocument()
  })
})

describe('Quick Add', () => {
  async function openAndFill() {
    const app = await start('/documents')
    await app.user.click(button('Quick Add'))
    await fillNewBill(app.user)
    return app
  }

  it('goes to Bills only once the bill is saved', async () => {
    const { server, user } = await openAndFill()
    const answer = held()
    server.next['POST /api/bills'] = answer.reply
    await submitNewBill(user)
    expect(screen.getByTestId('location')).toHaveTextContent('/documents')
    expect(dialog()).toBeInTheDocument()
    await answer.release(ok({}))
    await waitFor(noDialog)
    expect(screen.getByTestId('location')).toHaveTextContent('/bills')
    expect(sent(server)).toEqual([['POST /api/bills', NEW_BILL]])
  })

  it('stays open with the entries when the save fails and the data cannot be loaded', async () => {
    const { server, user } = await openAndFill()
    server.next['POST /api/bills'] = () => refused(500, 'INTERNAL_ERROR')
    server.next['GET /api/bills'] = offline
    await submitNewBill(user)
    expect(await within(dialog()).findByText(/may or may not have been saved/)).toBeInTheDocument()
    expect(field(/Bill name/)).toHaveValue('Gas cylinder')
    await submitNewBill(user)
    expect(await within(dialog()).findByText(/locked until your data reloads/)).toBeInTheDocument()
    expect(sent(server)).toHaveLength(1)
  })
})

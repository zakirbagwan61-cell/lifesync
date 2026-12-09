// @vitest-environment jsdom
// Changing subscriptions from the screens: API mode against a small stand-in backend that keeps its
// subscriptions, then the renewal badges, then LocalStorage mode.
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
import { readStored, seedStorage, storageFixture, subscriptions } from '../test/fixtures'
import { freezeToday, renderApp } from '../test/render'
import { ZONES, inZone, setNow } from '../test/timezone'
import { addMonths } from '../utils/helpers'

const SESSION = { token: 'test-token', expiresAt: '2099-01-01T00:00:00.000Z' }
const USER = { id: 'u1', name: 'Asha Account', email: 'asha@example.test' }
const OTHER = { id: 'u2', name: 'Ravi Account', email: 'ravi@example.test' }
const OTHERS = { id: 's-ravi', name: 'Ravi Gym', cost: 900, cycle: 'Monthly', nextRenewal: '2026-11-27', autoRenew: false }
const offline = () => Promise.reject(new TypeError('Failed to fetch'))
const invalid = (fields) => () =>
  new Response(JSON.stringify({ success: false, error: { code: 'VALIDATION_ERROR', message: 'x', fields } }), { status: 400 })

// `server.next['METHOD /url']` replaces the reply to one kind of request. Each account has its own
// subscriptions. A renewal is worked out from the date the server holds, as the real one does.
function makeServer() {
  const answers = apiAnswers({ '/api/reminders/snoozes': { snoozes: [] } })
  const server = { subscriptions: answers['/api/subscriptions'].subscriptions, next: {}, account: USER }
  const mine = (init) => init.headers.Authorization === `Bearer ${SESSION.token}`
  const set = (id, changes) =>
    (server.subscriptions = server.subscriptions.map((s) => (s.id === id ? { ...s, ...changes } : s)))
  const find = (id) => server.subscriptions.find((s) => s.id === id)
  const handle = (method, url, body, init) => {
    const special = server.next[`${method} ${url}`]
    if (special) return special(init)
    if (url === '/api/auth/me') return ok({ user: server.account })
    if (url === '/api/auth/logout') return ok({})
    if (url === '/api/auth/login') return ok({ ...SESSION, token: 'second-token', user: OTHER })
    if (method === 'GET') {
      if (url !== '/api/subscriptions') return ok(answers[url])
      return ok({ subscriptions: mine(init) ? server.subscriptions : [OTHERS] })
    }
    if (method === 'POST' && url === '/api/subscriptions') {
      server.subscriptions = [...server.subscriptions, { ...body, id: 's-new' }]
      return ok({ subscription: {} })
    }
    const [, id, renew] = url.match(/^\/api\/subscriptions\/([^/]+)(\/renew)?$/)
    if (renew) {
      const { nextRenewal: previousRenewal, cycle } = find(id)
      set(id, { nextRenewal: addMonths(previousRenewal, cycle === 'Yearly' ? 12 : 1) })
      return ok({ subscription: find(id), previousRenewal })
    }
    if (method === 'DELETE') {
      server.subscriptions = server.subscriptions.filter((s) => s.id !== id)
      return ok({ deletedSubscriptionId: id })
    }
    set(id, body)
    return ok({ subscription: find(id) })
  }
  server.set = set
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

async function start(route = '/subscriptions', { clientOptions, setUp } = {}) {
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
const sent = (server) =>
  server.fetch.mock.calls
    .filter(([, init]) => init.method !== 'GET')
    .map(([url, init]) => [`${init.method} ${url}`, init.body && JSON.parse(init.body)])
const sentPaths = (server) => sent(server).map(([request]) => request)

const button = (name) => screen.getByRole('button', { name })
const dialog = () => screen.getByRole('dialog')
const noDialog = () => expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
const row = (id) => document.querySelector(`tr[data-item-id="${id}"]`)
const toast = () => document.querySelector('.toast')
const toastSays = (text) => waitFor(() => expect(toast()).toHaveTextContent(text))
const undoButton = () => screen.queryByRole('button', { name: 'Undo' })
const field = (label) => within(dialog()).getByLabelText(label)
const everythingSaved = () => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))

const RENEW = 'Mark Netflix as renewed'
const TOGGLE = 'Auto-renew for Netflix'
const NETFLIX = '/api/subscriptions/s-netflix'
const NEW_SUBSCRIPTION = { name: 'Gym', cost: 750.5, cycle: 'Monthly', nextRenewal: '2027-01-31', autoRenew: true }

async function fillNew(user) {
  await user.type(field(/Service name/), '  Gym  ')
  await user.type(field(/Cost/), '750.5')
  await user.selectOptions(field(/Billing cycle/), 'Monthly')
  fireEvent.change(field(/Next renewal date/), { target: { value: '2027-01-31' } })
  await user.click(field(/Auto-renew is on/))
}
const submitNew = (user) => user.click(within(dialog()).getByRole('button', { name: 'Add subscription' }))
const saveChanges = (user) => user.click(within(dialog()).getByRole('button', { name: 'Save changes' }))
const confirmWith = (user, name) => user.click(within(dialog()).getByRole('button', { name }))
const openAdd = (user) => user.click(screen.getAllByRole('button', { name: 'Add subscription' })[0])

async function editDate(user, name, value) {
  await user.click(button(`Edit ${name}`))
  fireEvent.change(field(/Next renewal date/), { target: { value } })
  await saveChanges(user)
  await waitFor(noDialog)
}

async function signOut(user) {
  await user.click(button('Sign out'))
  await confirmWith(user, 'Sign out everywhere')
  await screen.findByRole('heading', { level: 1, name: 'Sign in' })
}

async function signInAsOther(server, user) {
  server.account = OTHER
  await user.type(screen.getByLabelText('Email'), OTHER.email)
  await user.type(screen.getByLabelText('Password'), 'a test passphrase')
  await user.click(button('Sign in'))
  await screen.findByRole('navigation', { name: 'Main navigation' })
}

describe('API mode', () => {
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
    it('sends the new subscription once, and closes only when it is saved', async () => {
      const { server, user } = await start()
      const answer = held()
      server.next['POST /api/subscriptions'] = answer.reply
      await openAdd(user)
      await fillNew(user)
      const submit = within(dialog()).getByRole('button', { name: 'Add subscription' })
      await user.click(submit)
      await user.click(submit)
      await user.keyboard('{Escape}')
      expect(submit).toHaveTextContent('Saving…')
      expect(sent(server)).toEqual([['POST /api/subscriptions', NEW_SUBSCRIPTION]])

      server.subscriptions = [...server.subscriptions, { ...NEW_SUBSCRIPTION, id: 's-gym' }]
      await answer.release(ok({}))
      await waitFor(noDialog)
      expect(row('s-gym')).toHaveTextContent('Gym')
      for (const url of Object.keys(apiAnswers())) {
        expect(server.fetch.mock.calls.filter(([u, init]) => u === url && init.method === 'GET'), url).toHaveLength(1)
      }
    })

    it('sends only what was changed', async () => {
      const { server, user } = await start()
      await user.click(button('Edit Netflix'))
      await user.clear(field(/Cost/))
      await user.type(field(/Cost/), '799')
      await user.click(field(/Auto-renew is on/))
      await saveChanges(user)
      await waitFor(noDialog)
      expect(sent(server)).toEqual([[`PATCH ${NETFLIX}`, { cost: 799, autoRenew: false }]])
      expect(row('s-netflix')).toHaveTextContent('₹799')
    })

    it('sends nothing when nothing was changed', async () => {
      const { server, user } = await start()
      await user.click(button('Edit Netflix'))
      await saveChanges(user)
      await waitFor(noDialog)
      expect(sent(server)).toEqual([])
    })

    it('keeps the form rules', async () => {
      const { server, user } = await start()
      await openAdd(user)
      await submitNew(user)
      for (const text of ['Service name is required', 'Cost is required', 'Billing cycle is required', 'Next renewal date is required']) {
        expect(within(dialog()).getByText(text)).toBeInTheDocument()
      }
      expect(field(/Service name/)).toHaveAttribute('maxLength', '60')
      await user.type(field(/Cost/), '1.234')
      fireEvent.change(field(/Next renewal date/), { target: { value: '2101-01-01' } })
      await submitNew(user)
      expect(within(dialog()).getByText('Cost can have at most 2 decimal places')).toBeInTheDocument()
      expect(within(dialog()).getByText('Next renewal date must be between 1900 and 2100')).toBeInTheDocument()
      expect(sent(server)).toEqual([])
    })

    it.each([
      ['name', /Service name/],
      ['cost', /Cost/],
      ['nextRenewal', /Next renewal date/],
    ])('shows a server error for %s beside the field and keeps what was typed', async (name, label) => {
      const { server, user } = await start()
      server.next['POST /api/subscriptions'] = invalid({ [name]: 'Refused by the server' })
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      expect(await within(dialog()).findByText('Refused by the server')).toBeInTheDocument()
      expect(field(label)).toHaveFocus()
      expect(field(/Service name/)).toHaveValue('Gym')
    })

    it.each([
      [404, 'SUBSCRIPTION_NOT_FOUND', undefined, 'That item no longer exists.'],
      [409, 'RECORD_LIMIT_REACHED', undefined, 'reached its record limit.'],
      [429, 'TOO_MANY_REQUESTS', { 'Retry-After': '20' }, 'Wait about 20 seconds'],
      [500, 'INTERNAL_ERROR', undefined, 'may or may not have been saved.'],
    ])('after %i %s keeps the form open and does not send again', async (status, code, headers, text) => {
      const { server, user } = await start()
      server.next['POST /api/subscriptions'] = () => refused(status, code, headers)
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      expect(await within(dialog()).findByRole('alert')).toHaveTextContent(text)
      expect(field(/Service name/)).toHaveValue('Gym')
      expect(sent(server)).toHaveLength(1)
    })

    it('says the save worked when only the reload fails, and locks until Retry', async () => {
      const { server, user } = await start()
      server.next['GET /api/subscriptions'] = offline
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      await waitFor(noDialog)
      expect(screen.getByRole('alert')).toHaveTextContent('Your change was saved')
      for (const name of [RENEW, TOGGLE, 'Edit Netflix', 'Delete Netflix', 'Add subscription', 'Quick Add']) {
        expect(button(name), name).toBeDisabled()
      }

      delete server.next['GET /api/subscriptions']
      await user.click(button('Retry'))
      await waitFor(() => expect(row('s-new')).toHaveTextContent('Gym'))
      expect(button(RENEW)).toBeEnabled()
      expect(sent(server)).toHaveLength(1)
    })

    it('says in a message that a save failed after the user left the page', async () => {
      const { server, user } = await start()
      const answer = held()
      server.next['POST /api/subscriptions'] = answer.reply
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      act(() => go('/bills')) // as the browser's Back button would
      await answer.release(refused(409, 'RECORD_LIMIT_REACHED'))
      await toastSays('"Gym": Not saved. Your account has reached its record limit.')
    })
  })

  describe('auto-renew', () => {
    it('switches off and on, sending only that value, and changes the badge only once saved', async () => {
      const { server, user } = await start()
      const answer = held()
      server.next[`PATCH ${NETFLIX}`] = answer.reply
      await user.click(button(TOGGLE))
      await user.click(button(TOGGLE))
      expect(button(TOGGLE)).toHaveTextContent('On')
      expect(button(TOGGLE)).toHaveAttribute('aria-disabled', 'true')
      expect(sent(server)).toEqual([[`PATCH ${NETFLIX}`, { autoRenew: false }]])

      server.set('s-netflix', { autoRenew: false })
      delete server.next[`PATCH ${NETFLIX}`]
      await answer.release(ok({}))
      await waitFor(() => expect(button(TOGGLE)).toHaveTextContent('Off'))
      expect(button(TOGGLE)).toHaveAttribute('aria-pressed', 'false')

      await user.click(button(TOGGLE))
      await waitFor(() => expect(button(TOGGLE)).toHaveTextContent('On'))
      expect(sent(server).at(-1)).toEqual([`PATCH ${NETFLIX}`, { autoRenew: true }])
    })

    it('says why it could not be switched, and leaves it as it was', async () => {
      const { server, user } = await start()
      server.next[`PATCH ${NETFLIX}`] = () => refused(429, 'TOO_MANY_REQUESTS')
      await user.click(button(TOGGLE))
      await toastSays('"Netflix": Not saved. Too many requests.')
      expect(button(TOGGLE)).toHaveTextContent('On')
      expect(sent(server)).toHaveLength(1)
    })
  })

  describe('renewing and undoing', () => {
    const renew = async (user) => {
      await user.click(button(RENEW))
      await toastSays('"Netflix" marked as renewed')
    }

    it('renews once without asking, and Undo puts the previous date back', async () => {
      const { server, user } = await start()
      const answer = held()
      server.next[`PATCH ${NETFLIX}/renew`] = answer.reply
      await user.click(button(RENEW))
      await user.click(button(RENEW))
      noDialog()
      expect(toast()).toBeNull() // nothing is claimed before the server answers
      expect(sent(server)).toEqual([[`PATCH ${NETFLIX}/renew`, undefined]])

      server.set('s-netflix', { nextRenewal: '2026-12-26' })
      await answer.release(ok({ subscription: { nextRenewal: '2026-12-26' }, previousRenewal: '2026-11-26' }))
      await toastSays('"Netflix" marked as renewed')
      expect(row('s-netflix')).toHaveTextContent('26 Dec 2026')

      await user.click(undoButton())
      await waitFor(() => expect(row('s-netflix')).toHaveTextContent('26 Nov 2026'))
      expect(sent(server).at(-1)).toEqual([`PATCH ${NETFLIX}`, { nextRenewal: '2026-11-26' }])
    })

    it.each([
      ['Monthly', '2027-01-31', '31 Jan 2027', '28 Feb 2027'],
      ['Yearly', '2028-02-29', '29 Feb 2028', '28 Feb 2029'],
      ['Monthly', '2026-03-15', '15 Mar 2026', '15 Apr 2026'], // long overdue: one cycle only
    ])('shows a %s renewal from %s, and Undo restores the exact date', async (cycle, from, before, after) => {
      const { server, user } = await start('/subscriptions', {
        setUp: (s) => s.set('s-netflix', { cycle, nextRenewal: from }),
      })
      await renew(user)
      expect(row('s-netflix')).toHaveTextContent(after)
      await user.click(undoButton())
      await waitFor(() => expect(row('s-netflix')).toHaveTextContent(before))
      expect(sent(server).at(-1)).toEqual([`PATCH ${NETFLIX}`, { nextRenewal: from }])
    })

    it('undoes to the date the server had, even if the screen showed an older one', async () => {
      const { server, user } = await start()
      server.set('s-netflix', { nextRenewal: '2026-12-26' }) // renewed on another device
      await renew(user)
      await user.click(undoButton())
      await waitFor(() => expect(sent(server)).toHaveLength(2))
      expect(sent(server)[1]).toEqual([`PATCH ${NETFLIX}`, { nextRenewal: '2026-12-26' }])
    })

    it('refuses Undo when the loaded date is no longer the renewed one', async () => {
      const { server, user } = await start()
      await renew(user)
      await editDate(user, 'Netflix', '2027-03-01')
      server.fetch.mockClear()
      await user.click(undoButton())
      await toastSays('"Netflix": Not undone. The renewal date has changed since this renewal.')
      expect(sent(server)).toEqual([])
      expect(row('s-netflix')).toHaveTextContent('1 Mar 2027')
    })

    it('refuses Undo when the subscription has been deleted', async () => {
      const { server, user } = await start()
      await renew(user)
      await user.click(button('Delete Netflix'))
      await confirmWith(user, 'Delete')
      await waitFor(() => expect(row('s-netflix')).toBeNull())
      await user.click(undoButton())
      await toastSays('Not undone. That subscription no longer exists.')
      expect(sentPaths(server)).toHaveLength(2)
    })

    it.each([
      ['another renewal', RENEW, `PATCH ${NETFLIX}/renew`],
      ['switching auto-renew', TOGGLE, `PATCH ${NETFLIX}`],
    ])('says Undo did not happen while %s is being saved', async (_name, control, request) => {
      const { server, user } = await start()
      await renew(user)
      server.next[request] = silent
      await user.click(button(control))
      await user.click(undoButton())
      await toastSays('"Netflix": Not undone. A renewal or another change to this subscription is still being saved.')
      expect(sent(server)).toHaveLength(2)
    })

    it('says when Undo itself is not confirmed, and does not send it again', async () => {
      const { server, user } = await start()
      await renew(user)
      server.next[`PATCH ${NETFLIX}`] = () => refused(500, 'INTERNAL_ERROR')
      await user.click(undoButton())
      await toastSays('may or may not have been saved.')
      expect(sent(server)).toHaveLength(2)
    })

    it('offers no Undo when the renewal was saved but the reload failed', async () => {
      const { server, user } = await start()
      server.next['GET /api/subscriptions'] = offline
      await renew(user)
      expect(undoButton()).not.toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveTextContent('Your change was saved')
      expect(button(RENEW)).toBeDisabled()
    })

    it.each([
      [404, 'SUBSCRIPTION_NOT_FOUND', undefined, 'Not saved. That item no longer exists.'],
      [409, 'SUBSCRIPTION_CHANGED', undefined, 'Not saved. The item may have been changed elsewhere.'],
      [409, 'SUBSCRIPTION_RENEWAL_LIMIT', undefined, 'Not saved. A subscription cannot be renewed past the year 2100.'],
      [429, 'TOO_MANY_REQUESTS', { 'Retry-After': '7' }, 'Wait about 7 seconds'],
      [500, 'INTERNAL_ERROR', undefined, 'may or may not have been saved.'],
    ])('after %i %s says so, offers no Undo and does not send again', async (status, code, headers, text) => {
      const { server, user } = await start()
      server.next[`PATCH ${NETFLIX}/renew`] = () => refused(status, code, headers)
      await user.click(button(RENEW))
      await toastSays(text)
      expect(toast()).toHaveTextContent('"Netflix":')
      expect(undoButton()).not.toBeInTheDocument()
      expect(sent(server)).toHaveLength(1)
    })

    it.each([
      ['takes too long', silent, { timeoutMs: 50 }],
      ['cannot be reached', offline, {}],
    ])('does not claim a renewal when the server %s', async (_name, reply, clientOptions) => {
      const { server, user } = await start('/subscriptions', { clientOptions })
      server.next[`PATCH ${NETFLIX}/renew`] = reply
      await user.click(button(RENEW))
      await toastSays('may or may not have been saved.')
      expect(sent(server)).toHaveLength(1)
    })
  })

  describe('deleting and saving at the same time', () => {
    it('deletes after asking, and moves the focus to the heading', async () => {
      const { server, user } = await start()
      await user.click(button('Delete Netflix'))
      expect(sent(server)).toEqual([])
      await confirmWith(user, 'Delete')
      await waitFor(() => expect(row('s-netflix')).toBeNull())
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
      expect(sentPaths(server)).toEqual([`DELETE ${NETFLIX}`])
    })

    it('says why a delete failed', async () => {
      const { server, user } = await start()
      server.next[`DELETE ${NETFLIX}`] = () => refused(404, 'SUBSCRIPTION_NOT_FOUND')
      await user.click(button('Delete Netflix'))
      await confirmWith(user, 'Delete')
      await toastSays('"Netflix": Not saved. That item no longer exists.')
    })

    it('holds every action of a subscription being saved, while another stays usable', async () => {
      const { server, user } = await start()
      server.next[`PATCH ${NETFLIX}/renew`] = silent
      await user.click(button(RENEW))
      for (const name of [RENEW, TOGGLE, 'Edit Netflix', 'Delete Netflix']) {
        expect(button(name), name).toHaveAttribute('aria-disabled', 'true')
        await user.click(button(name))
        noDialog()
      }
      expect(sent(server)).toHaveLength(1)

      expect(button('Auto-renew for Amazon Prime')).not.toHaveAttribute('aria-disabled')
      await user.click(button('Auto-renew for Amazon Prime'))
      await waitFor(() => expect(button('Auto-renew for Amazon Prime')).toHaveTextContent('On'))
      expect(sent(server)).toHaveLength(2)
    })
  })

  describe('other places', () => {
    it('adds from Quick Add and goes to Subscriptions only then', async () => {
      const { server, user } = await start('/tasks')
      const answer = held()
      server.next['POST /api/subscriptions'] = answer.reply
      await user.click(button('Quick Add'))
      await user.click(within(dialog()).getByRole('button', { name: 'Subscription' }))
      await fillNew(user)
      await submitNew(user)
      await user.click(within(dialog()).getByRole('button', { name: 'Bill' }))
      expect(field(/Service name/)).toHaveValue('  Gym  '.trim())
      expect(screen.getByTestId('location')).toHaveTextContent('/tasks')
      await answer.release(ok({}))
      await waitFor(noDialog)
      expect(screen.getByTestId('location')).toHaveTextContent('/subscriptions')
      expect(sent(server)).toEqual([['POST /api/subscriptions', NEW_SUBSCRIPTION]])
    })

    it.each([
      ['Reminders', '/reminders', null, 'Mark renewed'],
      ['the Dashboard', '/', /Next 7 days/, 'Mark renewed: Netflix'],
    ])('renews and undoes from %s, once', async (_name, route, tab, name) => {
      const { server, user } = await start(route)
      if (tab) await user.click(screen.getByRole('tab', { name: tab }))
      const answer = held()
      server.next[`PATCH ${NETFLIX}/renew`] = answer.reply
      await user.click(button(name))
      expect(button(name)).toHaveAttribute('aria-disabled', 'true')
      await user.click(button(name))
      expect(sent(server)).toHaveLength(1)

      server.set('s-netflix', { nextRenewal: '2026-12-26' })
      await answer.release(ok({ subscription: { nextRenewal: '2026-12-26' }, previousRenewal: '2026-11-26' }))
      await toastSays('"Netflix" marked as renewed')
      await user.click(undoButton())
      await waitFor(() => expect(sent(server)).toHaveLength(2))
      expect(sent(server)[1]).toEqual([`PATCH ${NETFLIX}`, { nextRenewal: '2026-11-26' }])
    })
  })

  describe('sign-out and account switching', () => {
    it.each([
      ['a renewal', RENEW, `PATCH ${NETFLIX}/renew`],
      ['an auto-renew change', TOGGLE, `PATCH ${NETFLIX}`],
    ])('cancels %s on its way and sends nothing more', async (_name, control, request) => {
      const { server, user } = await start()
      server.next[request] = silent
      await user.click(button(control))
      const [, init] = server.fetch.mock.calls.at(-1)
      await signOut(user)
      expect(init.signal.aborted).toBe(true)
      expect(sentPaths(server)).toEqual([request, 'POST /api/auth/logout'])
      expect(toast()).toBeNull()
    })

    it('does not renew or undo once sign-out has begun', async () => {
      const { server, user } = await start()
      await user.click(button(RENEW))
      await toastSays('marked as renewed')
      const logout = held()
      server.next['POST /api/auth/logout'] = logout.reply
      await user.click(button('Sign out'))
      await confirmWith(user, 'Sign out everywhere')
      server.fetch.mockClear()
      await user.click(button('Mark Amazon Prime as renewed'))
      await user.click(undoButton())
      expect(sent(server)).toEqual([])
      await logout.release(ok({}))
    })

    it('ignores a late renewal answer after another account signed in, which sees only its own', async () => {
      const { server, user } = await start()
      const answer = held()
      server.next[`PATCH ${NETFLIX}/renew`] = answer.reply
      await user.click(button(RENEW))
      await signOut(user)
      await signInAsOther(server, user)
      await user.click(screen.getByRole('link', { name: /Subscriptions/ }))
      server.fetch.mockClear()

      await answer.release(ok({ subscription: { nextRenewal: '2026-12-26' }, previousRenewal: '2026-11-26' }))
      expect(server.fetch).not.toHaveBeenCalled()
      expect(toast()).toBeNull()
      expect(row('s-ravi')).toHaveTextContent('Ravi Gym')
      expect(document.querySelectorAll('tr[data-item-id]')).toHaveLength(1)
      expect(button('Mark Ravi Gym as renewed')).not.toHaveAttribute('aria-disabled')
    })
  })
})

// ----- Renewal badges: worked out in the browser, from the browser's calendar date -----
const renewing = (id, nextRenewal) => ({ id, name: id, cost: 100, cycle: 'Monthly', nextRenewal, autoRenew: false })
// Today is 24 November 2026.
const BOUNDARIES = [
  renewing('yesterday', '2026-11-23'),
  renewing('today', '2026-11-24'),
  renewing('day7', '2026-12-01'),
  renewing('day8', '2026-12-02'),
]
const EXPECTED = {
  yesterday: ['danger', 'Renewal passed 1d ago'],
  today: ['warning', 'Renews today'],
  day7: ['warning', 'Renews in 7d'],
  day8: ['neutral', 'Renews in 8d'],
}
const badge = (id) => row(id).querySelector('td[data-label="Next renewal"] .badge')

function expectBadges() {
  for (const [id, [tone, text]] of Object.entries(EXPECTED)) {
    expect(badge(id), id).toHaveTextContent(text)
    expect(badge(id), id).toHaveClass(`tone-${tone}`)
  }
}

describe('renewal dates', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const times = ZONES.flatMap((zone) => [[zone, 0], [zone, 23]])

  it.each(times)('LocalStorage mode in %s at hour %i', (zone, hour) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    inZone(zone, () => {
      setNow(2026, 11, 24, hour, 30)
      renderApp('/subscriptions', { storage: storageFixture({ lifesync_subscriptions: BOUNDARIES }) })
      expectBadges()
    })
  })

  it('API mode uses the browser date, not the state the server sent', async () => {
    freezeToday()
    await start('/subscriptions', {
      setUp: (server) => {
        server.subscriptions = BOUNDARIES.map((s) => ({ ...s, renewalState: 'upcoming', daysUntilRenewal: 999 }))
      },
    })
    expectBadges()
  })

  it('updates the badge at midnight without changing what is saved', async () => {
    vi.useFakeTimers()
    setNow(2026, 11, 24, 23, 59)
    renderApp('/subscriptions', { storage: storageFixture({ lifesync_subscriptions: [renewing('today', '2026-11-24')] }) })
    expect(badge('today')).toHaveTextContent('Renews today')
    const before = everythingSaved()

    await act(() => vi.advanceTimersByTimeAsync(2 * 60_000))
    expect(badge('today')).toHaveTextContent('Renewal passed 1d ago')
    expect(everythingSaved()).toEqual(before)
  })
})

describe('LocalStorage mode', () => {
  beforeEach(() => {
    freezeToday()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('adds, switches, renews, undoes, edits and deletes at once, and calls no server', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    renderApp('/subscriptions')
    const stored = () => readStored('lifesync_subscriptions').at(-1)

    await openAdd(user)
    await fillNew(user)
    await submitNew(user)
    noDialog()
    expect(stored()).toEqual({ ...NEW_SUBSCRIPTION, id: expect.any(String) })

    await user.click(button('Auto-renew for Gym'))
    expect(stored().autoRenew).toBe(false)

    await user.click(button('Mark Gym as renewed'))
    expect(stored().nextRenewal).toBe('2027-02-28')
    await user.click(undoButton())
    expect(stored().nextRenewal).toBe('2027-01-31')

    await editDate(user, 'Gym', '2027-04-01')
    expect(stored().nextRenewal).toBe('2027-04-01')

    await user.click(button('Delete Gym'))
    await confirmWith(user, 'Delete')
    expect(readStored('lifesync_subscriptions')).toEqual(subscriptions)
    expect(readStored('lifesync_activity').slice(0, 6).map((e) => e.action)).toEqual([
      'deleted', 'updated', 'updated', 'renewed', 'updated', 'added',
    ])
    expect(fetch).not.toHaveBeenCalled()
  })
})

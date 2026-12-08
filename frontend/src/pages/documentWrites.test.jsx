// @vitest-environment jsdom
// Changing documents from the screens: API mode against a small stand-in backend that keeps its
// documents, then the expiry badges, then LocalStorage mode.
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
import { documents, readStored, seedStorage, storageFixture } from '../test/fixtures'
import { freezeToday, renderApp } from '../test/render'
import { ZONES, inZone, setNow } from '../test/timezone'

const SESSION = { token: 'test-token', expiresAt: '2099-01-01T00:00:00.000Z' }
const USER = { id: 'u1', name: 'Asha Account', email: 'asha@example.test' }
const OTHER = { id: 'u2', name: 'Ravi Account', email: 'ravi@example.test' }
const OTHERS_DOCUMENT = { id: 'd-ravi', type: 'Other', holder: 'Ravi Kumar', number: 'RAVI-0001', issueDate: '', expiryDate: '', notes: '' }
const offline = () => Promise.reject(new TypeError('Failed to fetch'))
const invalid = (fields) => () =>
  new Response(JSON.stringify({ success: false, error: { code: 'VALIDATION_ERROR', message: 'x', fields } }), { status: 400 })

// `server.next['METHOD /url']` replaces the reply to one kind of request. Each account has its own documents.
function makeServer() {
  const answers = apiAnswers()
  const server = { documents: answers['/api/documents'].documents, next: {}, account: USER }
  const mine = (init) => init.headers.Authorization === `Bearer ${SESSION.token}`
  const handle = (method, url, body, init) => {
    const special = server.next[`${method} ${url}`]
    if (special) return special(init)
    if (url === '/api/auth/me') return ok({ user: server.account })
    if (url === '/api/auth/logout') return ok({})
    if (url === '/api/auth/login') return ok({ ...SESSION, token: 'second-token', user: OTHER })
    if (method === 'GET') {
      if (url !== '/api/documents') return ok(answers[url])
      return ok({ documents: mine(init) ? server.documents : [OTHERS_DOCUMENT] })
    }
    if (method === 'POST' && url === '/api/documents') {
      server.documents = [...server.documents, { ...body, id: 'd-new' }]
      return ok({ document: {} })
    }
    if (method === 'POST' && url === '/api/bills') return ok({ bill: {} })
    const [, id] = url.match(/^\/api\/documents\/([^/]+)$/)
    if (method === 'DELETE') {
      server.documents = server.documents.filter((d) => d.id !== id)
      return ok({ deletedDocumentId: id })
    }
    server.documents = server.documents.map((d) => (d.id === id ? { ...d, ...body } : d))
    return ok({ document: {} })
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

async function start(route = '/documents', { clientOptions, setUp } = {}) {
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
const card = (id) => document.querySelector(`.doc-card[data-item-id="${id}"]`)
const toast = () => document.querySelector('.toast')
const toastSays = (text) => waitFor(() => expect(toast()).toHaveTextContent(text))
const field = (label) => within(dialog()).getByLabelText(label)
const everythingSaved = () => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))

const PASSPORT = 'Passport (Asha Verma)'
const PAN = 'PAN (Asha Verma)'
const NEW_DOCUMENT = { type: 'Other', holder: 'Meera Nair', number: 'ZZ-TEST-7788', issueDate: '2026-01-05', expiryDate: '2027-01-05', notes: 'Invented' }

async function fillNewDocument(user) {
  await user.selectOptions(field(/Document type/), 'Other')
  await user.type(field(/Holder name/), '  Meera Nair  ')
  await user.type(field(/Document number/), 'ZZ-TEST-7788')
  fireEvent.change(field(/Issue date/), { target: { value: '2026-01-05' } })
  fireEvent.change(field(/Expiry date/), { target: { value: '2027-01-05' } })
  await user.type(field(/Notes/), 'Invented')
}
const submitNew = (user) => user.click(within(dialog()).getByRole('button', { name: 'Add document' }))
const saveChanges = (user) => user.click(within(dialog()).getByRole('button', { name: 'Save changes' }))
const confirmWith = (user, name) => user.click(within(dialog()).getByRole('button', { name }))
const openAdd = (user) => user.click(screen.getAllByRole('button', { name: 'Add document' })[0])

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
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('ZZ-TEST-7788')
    vi.useRealTimers()
  })

  describe('adding and editing', () => {
    it('sends the new document once, and closes only when it is saved', async () => {
      const { server, user } = await start()
      const answer = held()
      server.next['POST /api/documents'] = answer.reply
      await openAdd(user)
      await fillNewDocument(user)
      const submit = within(dialog()).getByRole('button', { name: 'Add document' })
      await user.click(submit)
      await user.click(submit)
      await user.keyboard('{Escape}')
      expect(submit).toHaveTextContent('Saving…')
      expect(sent(server)).toEqual([['POST /api/documents', NEW_DOCUMENT]])

      server.documents = [...server.documents, { ...NEW_DOCUMENT, id: 'd-meera' }]
      await answer.release(ok({ document: {} }))
      await waitFor(noDialog)
      expect(card('d-meera')).toHaveTextContent('Meera Nair')
      for (const url of Object.keys(apiAnswers())) {
        expect(server.fetch.mock.calls.filter(([u, init]) => u === url && init.method === 'GET'), url).toHaveLength(1)
      }
    })

    it('sends only what was changed, including a cleared date', async () => {
      const { server, user } = await start()
      await user.click(button(`Edit ${PASSPORT}`))
      fireEvent.change(field(/Expiry date/), { target: { value: '' } })
      await saveChanges(user)
      await waitFor(noDialog)
      expect(sent(server)).toEqual([['PATCH /api/documents/d-passport', { expiryDate: '' }]])
      expect(card('d-passport')).toHaveTextContent('No expiry')
    })

    it('sends nothing when nothing was changed', async () => {
      const { server, user } = await start()
      await user.click(button(`Edit ${PASSPORT}`))
      await saveChanges(user)
      await waitFor(noDialog)
      expect(sent(server)).toEqual([])
    })

    it('keeps the form rules: required fields and expiry before issue send nothing', async () => {
      const { server, user } = await start()
      await openAdd(user)
      await submitNew(user)
      for (const text of ['Document type is required', 'Holder name is required', 'Document number is required']) {
        expect(within(dialog()).getByText(text)).toBeInTheDocument()
      }
      fireEvent.change(field(/Issue date/), { target: { value: '2026-05-01' } })
      fireEvent.change(field(/Expiry date/), { target: { value: '2026-04-30' } })
      await submitNew(user)
      expect(within(dialog()).getByText('Expiry date cannot be earlier than the issue date')).toBeInTheDocument()
      expect(sent(server)).toEqual([])
    })

    it.each([
      ['holder', /Holder name/],
      ['number', /Document number/],
      ['expiryDate', /Expiry date/],
    ])('shows a server error for %s beside the field and keeps what was typed', async (name, label) => {
      const { server, user } = await start()
      server.next['PATCH /api/documents/d-passport'] = invalid({ [name]: 'Refused by the server' })
      await user.click(button(`Edit ${PASSPORT}`))
      await user.clear(field(/Notes/))
      await user.type(field(/Notes/), 'Changed note')
      await saveChanges(user)
      expect(await within(dialog()).findByText('Refused by the server')).toBeInTheDocument()
      expect(field(label)).toHaveFocus()
      expect(field(/Notes/)).toHaveValue('Changed note')
    })

    it.each([
      [404, 'DOCUMENT_NOT_FOUND', undefined, 'That item no longer exists.'],
      [409, 'RECORD_LIMIT_REACHED', undefined, 'reached its record limit.'],
      [429, 'TOO_MANY_REQUESTS', { 'Retry-After': '20' }, 'Wait about 20 seconds'],
      [500, 'INTERNAL_ERROR', undefined, 'may or may not have been saved.'],
    ])('after %i %s keeps the form open and does not send again', async (status, code, headers, text) => {
      const { server, user } = await start()
      server.next['POST /api/documents'] = () => refused(status, code, headers)
      await openAdd(user)
      await fillNewDocument(user)
      await submitNew(user)
      const alert = await within(dialog()).findByRole('alert')
      expect(alert).toHaveTextContent(text)
      expect(alert).not.toHaveTextContent('ZZ-TEST-7788')
      expect(field(/Document number/)).toHaveValue('ZZ-TEST-7788')
      expect(sent(server)).toHaveLength(1)
    })

    it('does not claim success when the server takes too long', async () => {
      const { server, user } = await start('/documents', { clientOptions: { timeoutMs: 50 } })
      server.next['POST /api/documents'] = silent
      await openAdd(user)
      await fillNewDocument(user)
      await submitNew(user)
      expect(await within(dialog()).findByText(/may or may not have been saved/)).toBeInTheDocument()
      expect(sent(server)).toHaveLength(1)
    })

    it('says the save worked when only the reload fails, and locks documents and bills', async () => {
      const { server, user } = await start()
      server.next['GET /api/documents'] = offline
      await openAdd(user)
      await fillNewDocument(user)
      await submitNew(user)
      await waitFor(noDialog)
      expect(screen.getByRole('alert')).toHaveTextContent('Your change was saved')
      expect(button(`Edit ${PASSPORT}`)).toBeDisabled()
      expect(button(`Delete ${PAN}`)).toBeDisabled()
      expect(button('Quick Add')).toBeDisabled()

      delete server.next['GET /api/documents']
      await user.click(button('Retry'))
      await waitFor(() => expect(card('d-new')).toHaveTextContent('Meera Nair'))
      expect(button(`Edit ${PASSPORT}`)).toBeEnabled()
      expect(sent(server)).toHaveLength(1)
    })

    it('says in a message, without the number, that a save failed after the user left the page', async () => {
      const { server, user } = await start()
      const answer = held()
      server.next['POST /api/documents'] = answer.reply
      await openAdd(user)
      await fillNewDocument(user)
      await submitNew(user)
      act(() => go('/bills')) // as the browser's Back button would
      await answer.release(refused(409, 'RECORD_LIMIT_REACHED'))
      await toastSays('"Other (Meera Nair)": Not saved. Your account has reached its record limit.')
      expect(toast()).not.toHaveTextContent('ZZ-TEST-7788')
    })
  })

  describe('deleting', () => {
    it('deletes after asking, and moves the focus to the heading', async () => {
      const { server, user } = await start()
      await user.click(button(`Delete ${PASSPORT}`))
      expect(sent(server)).toEqual([])
      await confirmWith(user, 'Delete')
      await waitFor(() => expect(card('d-passport')).toBeNull())
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
      expect(sentPaths(server)).toEqual(['DELETE /api/documents/d-passport'])
    })

    it.each([
      [404, 'DOCUMENT_NOT_FOUND', 'That item no longer exists.'],
      [409, 'CONFLICT', 'may have been changed elsewhere.'],
      [429, 'TOO_MANY_REQUESTS', 'Too many requests.'],
      [500, 'INTERNAL_ERROR', 'may or may not have been saved.'],
    ])('after %i %s says so, naming the document but not its number', async (status, code, text) => {
      const { server, user } = await start()
      server.next['DELETE /api/documents/d-passport'] = () => refused(status, code)
      await user.click(button(`Delete ${PASSPORT}`))
      await confirmWith(user, 'Delete')
      await toastSays(text)
      expect(toast()).toHaveTextContent(`"${PASSPORT}":`)
      expect(toast()).not.toHaveTextContent('P1234567')
      expect(card('d-passport')).toBeInTheDocument()
      expect(sent(server)).toHaveLength(1)
    })

    it('holds both actions of a document being deleted, while another can be deleted too', async () => {
      const { server, user } = await start()
      const first = held()
      const second = held()
      server.next['DELETE /api/documents/d-passport'] = first.reply
      server.next['DELETE /api/documents/d-pan'] = second.reply
      await user.click(button(`Delete ${PASSPORT}`))
      await confirmWith(user, 'Delete')

      expect(button(`Delete ${PASSPORT}`)).toHaveAttribute('aria-disabled', 'true')
      await user.click(button(`Delete ${PASSPORT}`))
      await user.click(button(`Edit ${PASSPORT}`))
      noDialog()

      expect(button(`Delete ${PAN}`)).not.toHaveAttribute('aria-disabled')
      await user.click(button(`Delete ${PAN}`))
      await confirmWith(user, 'Delete')
      expect(sentPaths(server)).toEqual(['DELETE /api/documents/d-passport', 'DELETE /api/documents/d-pan'])

      server.documents = server.documents.filter((d) => d.id === 'd-insurance')
      await first.release(ok({}))
      await second.release(ok({}))
      await waitFor(() => expect(document.querySelectorAll('.doc-card')).toHaveLength(1))
      expect(button('Delete Insurance (Asha Verma)')).not.toHaveAttribute('aria-disabled')
    })
  })

  describe('Quick Add', () => {
    async function openQuickAddFor(type) {
      const app = await start('/tasks')
      await app.user.click(button('Quick Add'))
      await app.user.click(within(dialog()).getByRole('button', { name: type }))
      return app
    }
    const chip = (name) => within(dialog()).getByRole('button', { name })

    it('saves a document and goes to Documents only then', async () => {
      const { server, user } = await openQuickAddFor('Document')
      const answer = held()
      server.next['POST /api/documents'] = answer.reply
      await fillNewDocument(user)
      await submitNew(user)
      expect(screen.getByTestId('location')).toHaveTextContent('/tasks')
      await answer.release(ok({}))
      await waitFor(noDialog)
      expect(screen.getByTestId('location')).toHaveTextContent('/documents')
      expect(sent(server)).toEqual([['POST /api/documents', NEW_DOCUMENT]])
    })

    it('cannot switch away from a document being saved, and shows why it failed', async () => {
      const { server, user } = await openQuickAddFor('Document')
      const answer = held()
      server.next['POST /api/documents'] = answer.reply
      await fillNewDocument(user)
      await submitNew(user)

      expect(chip('Bill')).toHaveAttribute('aria-disabled', 'true')
      expect(chip('Document')).not.toHaveAttribute('aria-disabled')
      await user.click(chip('Bill'))
      expect(field(/Holder name/)).toHaveValue('Meera Nair')

      await answer.release(refused(409, 'RECORD_LIMIT_REACHED'))
      expect(await within(dialog()).findByRole('alert')).toHaveTextContent('reached its record limit.')
      expect(field(/Document number/)).toHaveValue('ZZ-TEST-7788')
      expect(chip('Bill')).not.toHaveAttribute('aria-disabled')
      await user.click(chip('Bill'))
      expect(field(/Bill name/)).toBeInTheDocument()
    })

    it('cannot switch from a bill being saved to a document', async () => {
      const { server, user } = await openQuickAddFor('Bill')
      const answer = held()
      server.next['POST /api/bills'] = answer.reply
      await user.type(field(/Bill name/), 'Gas')
      await user.selectOptions(field(/Category/), 'Other')
      await user.type(field(/Amount/), '10')
      await user.click(within(dialog()).getByRole('button', { name: 'Add bill' }))

      await user.click(chip('Document'))
      expect(field(/Bill name/)).toHaveValue('Gas')
      await answer.release(refused(429, 'TOO_MANY_REQUESTS'))
      expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Too many requests.')
      expect(field(/Bill name/)).toHaveValue('Gas')
    })
  })

  describe('sign-out and account switching', () => {
    it('cancels a save on its way and sends nothing more', async () => {
      const { server, user } = await start()
      server.next['DELETE /api/documents/d-passport'] = silent
      await user.click(button(`Delete ${PASSPORT}`))
      await confirmWith(user, 'Delete')
      const [, init] = server.fetch.mock.calls.at(-1)
      await signOut(user)
      expect(init.signal.aborted).toBe(true)
      expect(sentPaths(server)).toEqual(['DELETE /api/documents/d-passport', 'POST /api/auth/logout'])
      expect(toast()).toBeNull()
    })

    it('does not save once sign-out has begun', async () => {
      const { server, user } = await start()
      const logout = held()
      server.next['POST /api/auth/logout'] = logout.reply
      await user.click(button('Sign out'))
      await confirmWith(user, 'Sign out everywhere')
      await user.click(button(`Delete ${PASSPORT}`))
      await confirmWith(user, 'Delete')
      expect(sentPaths(server)).toEqual(['POST /api/auth/logout'])
      expect(toast()).toBeNull()
      await logout.release(ok({}))
    })

    it('drops an open delete question when the session ends', async () => {
      const { server, user } = await start()
      await user.click(button(`Delete ${PASSPORT}`))
      server.next['GET /api/auth/me'] = () => refused(401, 'UNAUTHORIZED')
      await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
      await screen.findByRole('heading', { level: 1, name: 'Sign in' })
      noDialog()
      expect(sent(server)).toEqual([])
    })

    it('ignores a late answer after another account signed in, which sees only its own documents', async () => {
      const { server, user } = await start()
      const answer = held()
      server.next['PATCH /api/documents/d-passport'] = answer.reply
      await user.click(button(`Edit ${PASSPORT}`))
      await user.clear(field(/Holder name/))
      await user.type(field(/Holder name/), 'Changed Name')
      await saveChanges(user)
      act(() => go('/bills'))
      await signOut(user)
      await signInAsOther(server, user)
      await user.click(screen.getByRole('link', { name: /Documents/ }))
      server.fetch.mockClear()

      await answer.release(refused(500, 'INTERNAL_ERROR'))
      expect(server.fetch).not.toHaveBeenCalled()
      expect(toast()).toBeNull()
      expect(card('d-ravi')).toHaveTextContent('Ravi Kumar')
      expect(document.querySelectorAll('.doc-card')).toHaveLength(1)
      expect(document.body).not.toHaveTextContent('P1234567')
      expect(button('Delete Other (Ravi Kumar)')).not.toHaveAttribute('aria-disabled')
    })

    it('never puts a document number in an address', async () => {
      const { server, user } = await start()
      await openAdd(user)
      await fillNewDocument(user)
      await submitNew(user)
      await waitFor(noDialog)
      await user.click(button('Delete Other (Meera Nair)'))
      await confirmWith(user, 'Delete')
      await waitFor(() => expect(card('d-new')).toBeNull())
      for (const [url] of server.fetch.mock.calls) expect(url).not.toContain('ZZ-TEST-7788')
      expect(screen.getByTestId('location')).toHaveTextContent('/documents')
    })
  })
})

// ----- Expiry badges: worked out in the browser, from the browser's calendar date -----
const expiring = (id, expiryDate) => ({ id, type: 'Other', holder: id, number: `N-${id}`, issueDate: '', expiryDate, notes: '' })
// Today is 24 November 2026.
const BOUNDARIES = [
  expiring('yesterday', '2026-11-23'),
  expiring('today', '2026-11-24'),
  expiring('day60', '2027-01-23'),
  expiring('day61', '2027-01-24'),
  expiring('never', ''),
]
const EXPECTED = {
  yesterday: ['Expired', 'Expired 1 day ago'],
  today: ['Expiring soon', 'Expires today'],
  day60: ['Expiring soon', 'Expires in 60 days'],
  day61: ['Valid', 'Expires in 61 days'],
  never: [null, 'No expiry'],
}

function expectBadges() {
  for (const [id, [badge, text]] of Object.entries(EXPECTED)) {
    expect(card(id).querySelector('.badge')?.textContent ?? null, id).toBe(badge)
    expect(card(id), id).toHaveTextContent(text)
  }
  expect(document.querySelector('.alert-banner:not(.local-data-notice)')).toHaveTextContent(
    '1 expired, 2 expiring within 60 days'
  )
}

describe('expiry dates', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const times = ZONES.flatMap((zone) => [[zone, 0], [zone, 23]])

  it.each(times)('LocalStorage mode in %s at hour %i', (zone, hour) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    inZone(zone, () => {
      setNow(2026, 11, 24, hour, 30)
      renderApp('/documents', { storage: storageFixture({ lifesync_documents: BOUNDARIES }) })
      expectBadges()
    })
  })

  it('API mode uses the browser date, not the status the server sent', async () => {
    freezeToday()
    await start('/documents', {
      setUp: (server) => {
        server.documents = BOUNDARIES.map((d) => ({ ...d, expiryStatus: 'valid', daysUntilExpiry: 999 }))
      },
    })
    expectBadges()
  })

  it('moves a document to Expired at midnight without changing what is saved', async () => {
    vi.useFakeTimers()
    setNow(2026, 11, 24, 23, 59)
    renderApp('/documents', { storage: storageFixture({ lifesync_documents: [expiring('today', '2026-11-24')] }) })
    expect(card('today')).toHaveTextContent('Expires today')
    const before = everythingSaved()

    await act(() => vi.advanceTimersByTimeAsync(2 * 60_000))
    expect(card('today')).toHaveTextContent('Expired 1 day ago')
    expect(card('today').querySelector('.badge')).toHaveTextContent('Expired')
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

  it('adds, edits and deletes at once, logs each, and calls no server', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    renderApp('/documents')

    await openAdd(user)
    await fillNewDocument(user)
    await submitNew(user)
    noDialog()
    const added = readStored('lifesync_documents').at(-1)
    expect(added).toEqual({ ...NEW_DOCUMENT, id: expect.any(String) })

    await user.click(button('Edit Other (Meera Nair)'))
    await user.clear(field(/Holder name/))
    await user.type(field(/Holder name/), 'Meera N')
    await saveChanges(user)
    noDialog()
    expect(readStored('lifesync_documents').at(-1)).toEqual({ ...added, holder: 'Meera N' })

    await user.click(button('Delete Other (Meera N)'))
    await confirmWith(user, 'Delete')
    expect(readStored('lifesync_documents')).toEqual(documents)
    expect(readStored('lifesync_activity').slice(0, 3).map((e) => e.action)).toEqual(['deleted', 'updated', 'added'])
    expect(fetch).not.toHaveBeenCalled()
  })
})

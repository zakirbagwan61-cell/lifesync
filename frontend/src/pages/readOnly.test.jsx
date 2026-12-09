// @vitest-environment jsdom
// In API mode only bills and documents can be changed: every other control that changes data is shown but
// disabled. LocalStorage mode must have none of this. What the usable controls do is in
// billWrites.test.jsx and documentWrites.test.jsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import App from '../App'
import AuthRoot from '../auth/AuthRoot'
import { SESSION_KEY } from '../auth/session'
import QuickAdd from '../components/layout/QuickAdd'
import { AppProvider } from '../context/AppContext'
import { ConfirmProvider } from '../context/ConfirmContext'
import { ToastProvider } from '../context/ToastContext'
import { READ_ONLY_HINT } from '../hooks/useReadOnly'
import useReminderActions from '../hooks/useReminderActions'
import { bills, documents, seedStorage, storageFixture, subscriptions } from '../test/fixtures'
import { apiAnswers, dataFetch, emptyAnswers, ok } from '../test/apiFixtures'
import { freezeToday, renderApp } from '../test/render'

const SESSION = { token: 'test-token', expiresAt: '2099-01-01T00:00:00.000Z' }
const USER = { id: 'u1', name: 'Backend Ravi', email: 'ravi@example.test' }

// One snoozed reminder, so that Unsnooze has something to act on.
const accountWithSnooze = () =>
  apiAnswers({ '/api/reminders/snoozes': { snoozes: [{ reminderId: 'task-t-fees', snoozedUntil: '2026-11-27' }] } })

const backend = (answers = accountWithSnooze()) =>
  vi.fn(dataFetch({ answers, replies: { '/api/auth/me': () => ok({ user: USER }) } }))

const everythingSaved = () => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))

// The same for the data saved in the browser.
const withSnooze = () => storageFixture({ lifesync_snoozes: { 'task-t-fees': '2026-11-27' } })
const emptied = () =>
  storageFixture({
    lifesync_bills: [],
    lifesync_documents: [],
    lifesync_subscriptions: [],
    lifesync_tasks: [],
    lifesync_appointments: [],
    lifesync_activity: [],
  })

function Location() {
  const { pathname, search } = useLocation()
  return <div data-testid="location">{pathname + search}</div>
}

// The browser holds no records, so everything on screen comes from the account.
async function renderApiApp(route, { answers } = {}) {
  seedStorage(emptied())
  localStorage.setItem('lifesync_user', JSON.stringify('Asha'))
  localStorage.setItem('lifesync-theme', 'light') // the app saves this on load; not account data
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(SESSION))
  const fetch = backend(answers)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={[route]}>
      <AuthRoot dataSource="api" clientOptions={{ fetch }}>
        <AppProvider>
          <ConfirmProvider>
            <ToastProvider>
              <App />
              <Location />
            </ToastProvider>
          </ConfirmProvider>
        </AppProvider>
      </AuthRoot>
    </MemoryRouter>
  )
  await screen.findByRole('navigation', { name: 'Main navigation' })
  return { user, fetch }
}

// Every place with write controls: a page, the tab to open there, and the names of those controls.
const PLACES = [
  {
    place: 'Bills, upcoming',
    route: '/bills',
    controls: [],
    usable: ['Add bill', 'Mark House rent as paid', 'Edit House rent', 'Delete House rent'],
  },
  {
    place: 'Bills, history',
    route: '/bills',
    tab: /Payment history/,
    controls: [],
    usable: ['Reopen Water bill', 'Edit Water bill', 'Delete Water bill'],
  },
  {
    place: 'Documents',
    route: '/documents',
    controls: [],
    usable: ['Add document', 'Edit PAN (Asha Verma)', 'Delete PAN (Asha Verma)'],
  },
  {
    place: 'Subscriptions',
    route: '/subscriptions',
    controls: [],
    usable: ['Add subscription', 'Auto-renew for Netflix', 'Mark Netflix as renewed', 'Edit Netflix', 'Delete Netflix'],
  },
  {
    place: 'Tasks',
    route: '/tasks',
    controls: ['Add task', 'Mark as done: Buy groceries', 'Edit Buy groceries', 'Delete Buy groceries'],
  },
  {
    place: 'Completed tasks',
    route: '/tasks?focus=t-done',
    controls: ['Mark as pending: Book flight tickets', 'Edit Book flight tickets', 'Delete Book flight tickets'],
  },
  {
    place: 'Appointments',
    route: '/tasks',
    tab: /Appointments/,
    controls: ['Add appointment', 'Mark as done: Team meeting', 'Edit Team meeting', 'Delete Team meeting'],
  },
  { place: 'Activity', route: '/activity', controls: ['Clear history'] },
  {
    place: 'Reminders, upcoming',
    route: '/reminders',
    controls: ['Mark done', 'Snooze duration for House rent'],
    usable: ['Mark paid', 'Mark renewed'],
  },
  {
    place: 'Reminders, overdue',
    route: '/reminders',
    tab: /^Overdue/,
    controls: ['Mark done', 'Snooze duration for Mobile recharge'],
    usable: ['Mark paid'],
  },
  { place: 'Reminders, snoozed', route: '/reminders', tab: /^Snoozed/, controls: ['Unsnooze'] },
  {
    place: 'Dashboard',
    route: '/',
    controls: ['Mark done: Buy groceries', 'Snooze duration for Team meeting'],
    usable: ['Mark paid: Electricity bill'],
  },
]

// Buttons and lists that only change what is shown. Anything not listed here must be disabled in API mode.
const SAFE_NAMES = [
  /^Open menu$/,
  /^Switch to (light|dark) mode$/,
  /^Sign out$/,
  /^Filter /,
  /^(Previous|Next|Today)$/,
  /^Bills$/, // the Needs attention filter
  /^Show (\d+ more|fewer)$/,
]

// The controls API mode leaves usable: Quick Add and everything that changes a bill, a document or a
// subscription.
const USABLE = new Set([
  'Quick Add',
  'Add bill',
  'Mark paid',
  ...bills.flatMap(({ title }) => [
    `Mark ${title} as paid`,
    `Mark paid: ${title}`,
    `Reopen ${title}`,
    `Edit ${title}`,
    `Delete ${title}`,
  ]),
  'Add document',
  ...documents.flatMap(({ type, holder }) => [`Edit ${type} (${holder})`, `Delete ${type} (${holder})`]),
  'Add subscription',
  'Mark renewed',
  ...subscriptions.flatMap(({ name }) => [
    `Auto-renew for ${name}`,
    `Mark ${name} as renewed`,
    `Mark renewed: ${name}`,
    `Edit ${name}`,
    `Delete ${name}`,
  ]),
])

const nameOf = (el) => el.getAttribute('aria-label') ?? el.textContent.trim()

const writeControls = () =>
  [...document.querySelectorAll('button, select')].filter(
    (el) =>
      el.getAttribute('role') !== 'tab' &&
      !el.matches('.cal-day, .week-col') &&
      !el.closest('.seg') && // chart switches
      !SAFE_NAMES.some((pattern) => pattern.test(nameOf(el)))
  )

const enabledOtherControls = () =>
  writeControls().filter((el) => !el.disabled && !USABLE.has(nameOf(el))).map(nameOf)

const controlsNamed = (name) =>
  [...document.querySelectorAll('button, select')].filter((el) => nameOf(el) === name)

const openTab = async (user, tab) => {
  if (tab) await user.click(screen.getByRole('tab', { name: tab }))
}

const expectNothingOpened = () => {
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(document.querySelector('.toast')).toBeNull()
}

const onlyReads = (fetch) => expect(fetch.mock.calls.filter(([, init]) => init.method !== 'GET')).toEqual([])

beforeEach(() => {
  freezeToday()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('API mode', () => {
  it.each(PLACES)('$place: other write controls are shown, disabled and do nothing', async ({ route, tab, controls }) => {
    const { user, fetch } = await renderApiApp(route)
    await openTab(user, tab)
    const before = everythingSaved()

    for (const name of controls) {
      const found = controlsNamed(name)
      expect(found.length, name).toBeGreaterThan(0)
      for (const control of found) {
        expect(control, name).toBeDisabled()
        expect(control, name).toHaveAttribute('title', READ_ONLY_HINT)
        if (control.tagName === 'SELECT') {
          fireEvent.change(control, { target: { value: '1' } }) // gets past `disabled`, as a script could
        } else {
          await user.click(control)
          control.focus()
          await user.keyboard('{Enter} ')
        }
        expectNothingOpened()
      }
    }

    expect(everythingSaved()).toEqual(before)
    onlyReads(fetch)
  })

  it.each(PLACES.filter((p) => p.usable))('$place: the changeable controls and Quick Add are usable', async ({ route, tab, usable }) => {
    const { user } = await renderApiApp(route)
    await openTab(user, tab)
    for (const name of [...usable, 'Quick Add']) {
      const found = controlsNamed(name)
      expect(found.length, name).toBeGreaterThan(0)
      for (const control of found) {
        expect(control, name).toBeEnabled()
        expect(control.getAttribute('title'), name).not.toBe(READ_ONLY_HINT)
      }
    }
  })

  // Catches a control that is added later, or was missed above.
  it.each(PLACES)('$place: nothing else is left enabled', async ({ route, tab }) => {
    const { user } = await renderApiApp(route)
    await openTab(user, tab)
    expect(enabledOtherControls()).toEqual([])
  })

  it.each([
    ['/tasks', undefined, 'Add task'],
    ['/tasks', /Appointments/, 'Add appointment'],
  ])('disables both Add buttons of an empty %s page (%s)', async (route, tab, name) => {
    const { user } = await renderApiApp(route, { answers: emptyAnswers() })
    await openTab(user, tab)
    const buttons = controlsNamed(name)
    expect(buttons).toHaveLength(2)
    for (const button of buttons) expect(button).toBeDisabled()
  })

  it.each([
    ['/bills', 'Add bill'],
    ['/documents', 'Add document'],
    ['/subscriptions', 'Add subscription'],
  ])('offers both Add buttons of an empty %s page', async (route, name) => {
    await renderApiApp(route, { answers: emptyAnswers() })
    const buttons = controlsNamed(name)
    expect(buttons).toHaveLength(2)
    for (const button of buttons) expect(button).toBeEnabled()
  })

  it.each(['/calendar', '/search?q=rent', '/no-such-page'])('has no usable write control at %s', async (route) => {
    await renderApiApp(route)
    expect(enabledOtherControls()).toEqual([])
  })

  it('still lets the search box, filters and links work', async () => {
    const { user } = await renderApiApp('/bills')
    await user.selectOptions(screen.getByLabelText('Filter by category'), 'Rent')
    expect(screen.queryByText('Mobile recharge')).not.toBeInTheDocument()
    await user.type(screen.getByRole('combobox', { name: 'Search bills, documents, tasks' }), 'netflix{Enter}')
    expect(screen.getByTestId('location')).toHaveTextContent('/search?q=netflix')
  })

  // Renders its children only once the account's data has loaded.
  const signedInWrapper = ({ children }) => (
    <MemoryRouter>
      <AuthRoot dataSource="api" clientOptions={{ fetch: backend() }}>
        <AppProvider>
          <ConfirmProvider>
            <ToastProvider>{children}</ToastProvider>
          </ConfirmProvider>
        </AppProvider>
      </AuthRoot>
    </MemoryRouter>
  )

  it('offers only a bill, a document or a subscription in Quick Add', async () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(SESSION))
    render(
      <>
        <QuickAdd isOpen onClose={() => {}} />
        <p>loaded</p>
      </>,
      { wrapper: signedInWrapper }
    )
    await screen.findByText('loaded')
    expect(screen.getByRole('button', { name: 'Bill' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Document' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Subscription' })).toBeEnabled()
    for (const name of ['Task', 'Appointment']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
      expect(screen.getByRole('button', { name })).toHaveAttribute('title', READ_ONLY_HINT)
    }
  })

  it('ignores the shared reminder actions even when they are called directly', async () => {
    seedStorage(storageFixture())
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(SESSION))
    const { result } = renderHook(() => useReminderActions(), { wrapper: signedInWrapper })
    await waitFor(() => expect(result.current).not.toBeNull())
    const before = everythingSaved()
    for (const [kind, sourceId] of [
      ['task', 't-groceries'],
      ['appointment', 'a-team'],
    ]) {
      const reminder = { id: `${kind}-${sourceId}`, kind, sourceId, title: kind }
      result.current.markDone(reminder)
      result.current.snooze(reminder, 1)
    }
    result.current.snooze({ id: 'bill-b-power', kind: 'bill', sourceId: 'b-power', title: 'bill' }, 1)
    result.current.snooze({ id: 'subscription-s-netflix', kind: 'subscription', sourceId: 's-netflix', title: 'sub' }, 1)
    expect(document.querySelector('.toast')).toBeNull()
    expect(everythingSaved()).toEqual(before)
  })
})

describe('LocalStorage mode', () => {
  const open = async (route, tab, storage = withSnooze()) => {
    const user = userEvent.setup()
    renderApp(route, { storage })
    await openTab(user, tab)
    return user
  }

  it.each(PLACES)('$place: every control is as before', async ({ route, tab, controls, usable = [] }) => {
    await open(route, tab)
    for (const name of [...controls, ...usable, 'Quick Add']) {
      const found = controlsNamed(name)
      expect(found.length, name).toBeGreaterThan(0)
      for (const control of found) expect(control, name).toBeEnabled()
    }
    expect(document.querySelectorAll(':disabled')).toHaveLength(0)
    expect(screen.queryByTitle(READ_ONLY_HINT)).not.toBeInTheDocument()
  })

  it('keeps the original tooltips', async () => {
    await open('/subscriptions')
    expect(screen.getByRole('button', { name: 'Edit Netflix' })).toHaveAttribute('title', 'Edit')
    expect(screen.getByRole('button', { name: 'Auto-renew for Netflix' })).toHaveAttribute('title', 'Click to toggle auto-renew')
    expect(screen.getByRole('button', { name: 'Quick Add' })).not.toHaveAttribute('title')
  })

  it('still changes data from the controls', async () => {
    const user = await open('/subscriptions')
    await user.click(screen.getByRole('button', { name: 'Auto-renew for Netflix' }))
    expect(JSON.parse(localStorage.getItem('lifesync_subscriptions'))[0].autoRenew).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Quick Add' }))
    expect(screen.getByRole('dialog', { name: 'Quick Add' })).toBeInTheDocument()
  })
})

// @vitest-environment jsdom
// Changing tasks from the screens: API mode against a small stand-in backend that keeps its tasks, then
// the due badges, then LocalStorage mode. Appointments are in appointmentWrites.test.jsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ok, refused, silent } from '../test/apiFixtures'
import { readStored, seedStorage, storageFixture, tasks } from '../test/fixtures'
import {
  OTHERS_TASK, button, confirmWith, dialog, everythingSaved, field, held, invalid, navigate, noDialog, offline,
  openTab, reminderButton, row, sent, sentPaths, signInAsOther, signOut, start, toast, toastSays, undoButton,
} from '../test/itemServer'
import { freezeToday, renderApp } from '../test/render'
import { ZONES, inZone, setNow } from '../test/timezone'

const GROCERIES = '/api/tasks/t-groceries'
const DONE = 'Mark as done: Buy groceries'
const PENDING = 'Mark as pending: Book flight tickets'
const NEW_TASK = { title: 'Pay rent', priority: 'High', deadline: '2026-12-01' }
const ZONE = { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }

async function fillNew(user) {
  await user.type(field(/Task/), '  Pay rent  ')
  await user.selectOptions(field(/Priority/), 'High')
  fireEvent.change(field(/Deadline/), { target: { value: '2026-12-01' } })
}
const submitNew = (user) => user.click(within(dialog()).getByRole('button', { name: 'Add task' }))
const saveChanges = (user) => user.click(within(dialog()).getByRole('button', { name: 'Save changes' }))
const openAdd = (user) => user.click(screen.getAllByRole('button', { name: 'Add task' })[0])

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
    it('sends the new task once, and closes only when it is saved', async () => {
      const { server, user } = await start()
      const answer = held()
      server.next['POST /api/tasks'] = answer.reply
      await openAdd(user)
      await fillNew(user)
      const submit = within(dialog()).getByRole('button', { name: 'Add task' })
      await user.click(submit)
      await user.click(submit)
      await user.keyboard('{Escape}')
      expect(submit).toHaveTextContent('Saving…')
      expect(sent(server)).toEqual([['POST /api/tasks', NEW_TASK]])

      server.tasks = [...server.tasks, { ...NEW_TASK, id: 't-rent', completed: false, completedAt: null }]
      await answer.release(ok({}))
      await waitFor(noDialog)
      expect(row('t-rent')).toHaveTextContent('Pay rent')
      for (const url of ['/api/tasks', '/api/appointments', '/api/bills', '/api/activity']) {
        expect(server.fetch.mock.calls.filter(([u, init]) => u === url && init.method === 'GET'), url).toHaveLength(1)
      }
    })

    it('sends only what was changed', async () => {
      const { server, user } = await start()
      await user.click(button('Edit Buy groceries'))
      await user.selectOptions(field(/Priority/), 'Low')
      await saveChanges(user)
      await waitFor(noDialog)
      expect(sent(server)).toEqual([[`PATCH ${GROCERIES}`, { priority: 'Low' }]])
      expect(row('t-groceries')).toHaveTextContent('Low')
    })

    it('sends nothing when nothing was changed', async () => {
      const { server, user } = await start()
      await user.click(button('Edit Buy groceries'))
      await saveChanges(user)
      await waitFor(noDialog)
      expect(sent(server)).toEqual([])
    })

    it('keeps the form rules', async () => {
      const { server, user } = await start()
      await openAdd(user)
      await submitNew(user)
      for (const text of ['Task is required', 'Priority is required', 'Deadline is required']) {
        expect(within(dialog()).getByText(text)).toBeInTheDocument()
      }
      expect(field(/Task/)).toHaveAttribute('maxLength', '100')
      fireEvent.change(field(/Deadline/), { target: { value: '2101-01-01' } })
      await submitNew(user)
      expect(within(dialog()).getByText('Deadline must be between 1900 and 2100')).toBeInTheDocument()
      expect(sent(server)).toEqual([])
    })

    it.each([
      ['title', /Task/],
      ['priority', /Priority/],
      ['deadline', /Deadline/],
    ])('shows a server error for %s beside the field and keeps what was typed', async (name, label) => {
      const { server, user } = await start()
      server.next['POST /api/tasks'] = invalid({ [name]: 'Refused by the server' })
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      expect(await within(dialog()).findByText('Refused by the server')).toBeInTheDocument()
      expect(field(label)).toHaveFocus()
      expect(field(/Task/)).toHaveValue('Pay rent')
    })

    it.each([
      [404, 'TASK_NOT_FOUND', undefined, 'That item no longer exists.'],
      [409, 'RECORD_LIMIT_REACHED', undefined, 'reached its record limit.'],
      [429, 'TOO_MANY_REQUESTS', { 'Retry-After': '20' }, 'Wait about 20 seconds'],
      [500, 'INTERNAL_ERROR', undefined, 'may or may not have been saved.'],
    ])('after %i %s keeps the form open and does not send again', async (status, code, headers, text) => {
      const { server, user } = await start()
      server.next['POST /api/tasks'] = () => refused(status, code, headers)
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      expect(await within(dialog()).findByRole('alert')).toHaveTextContent(text)
      expect(field(/Task/)).toHaveValue('Pay rent')
      expect(sent(server)).toHaveLength(1)
    })

    it('keeps the form open when the server takes too long, and does not send again', async () => {
      const { server, user } = await start('/tasks', { clientOptions: { timeoutMs: 50 } })
      server.next['POST /api/tasks'] = silent
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      expect(await within(dialog()).findByRole('alert')).toHaveTextContent('may or may not have been saved.')
      expect(sent(server)).toHaveLength(1)
    })

    it('says the save worked when only the reload fails, and locks until Retry', async () => {
      const { server, user } = await start()
      server.next['GET /api/tasks'] = offline
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      await waitFor(noDialog)
      expect(screen.getByRole('alert')).toHaveTextContent('Your change was saved')
      for (const name of [DONE, 'Edit Buy groceries', 'Delete Buy groceries', 'Add task', 'Quick Add']) {
        expect(button(name), name).toBeDisabled()
      }

      delete server.next['GET /api/tasks']
      await user.click(button('Retry'))
      await waitFor(() => expect(row('t-new')).toHaveTextContent('Pay rent'))
      expect(button(DONE)).toBeEnabled()
      expect(sent(server)).toHaveLength(1)
    })

    it('says in a message that a save failed after the user left the page', async () => {
      const { server, user } = await start()
      const answer = held()
      server.next['POST /api/tasks'] = answer.reply
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      await navigate('/bills') // as the browser's Back button would
      await answer.release(refused(409, 'RECORD_LIMIT_REACHED'))
      await toastSays('"Pay rent": Not saved. Your account has reached its record limit.')
    })
  })

  describe('finishing and reopening', () => {
    it('saves the time zone, then finishes the task once, and moves the focus to the heading', async () => {
      const { server, user } = await start()
      const answer = held()
      server.next[`PATCH ${GROCERIES}/complete`] = answer.reply
      await user.click(button(DONE))
      await user.click(button(DONE))
      expect(button(DONE)).toHaveAttribute('aria-disabled', 'true')
      await waitFor(() => expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', `PATCH ${GROCERIES}/complete`]))
      expect(sent(server)[0][1]).toEqual(ZONE)
      expect(toast()).toBeNull() // nothing is claimed before the server answers

      delete server.next[`PATCH ${GROCERIES}/complete`]
      server.set('task', 't-groceries', { completed: true, completedAt: '2026-11-24' })
      await answer.release(ok({}))
      await waitFor(() => expect(row('t-groceries')).toBeNull()) // the Pending filter no longer lists it
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
      expect(sent(server)).toHaveLength(2)
    })

    it('does not finish the task when the time zone cannot be saved', async () => {
      const { server, user } = await start()
      server.next['PATCH /api/auth/me'] = offline
      await user.click(button(DONE))
      await toastSays('"Buy groceries": Not saved. The server could not be reached or refused the request.')
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me'])
      expect(row('t-groceries')).not.toBeNull()
    })

    it('still finishes the task when the server does not know the time zone name', async () => {
      const { server, user } = await start()
      server.next['PATCH /api/auth/me'] = invalid({ timeZone: 'unknown' })
      await user.click(button(DONE))
      await waitFor(() => expect(row('t-groceries')).toBeNull())
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', `PATCH ${GROCERIES}/complete`])
    })

    it('reopens a finished task without saving the time zone', async () => {
      const { server, user } = await start('/tasks?focus=t-done')
      await user.click(button(PENDING))
      await waitFor(() => expect(button('Mark as done: Book flight tickets')).toBeInTheDocument())
      expect(sent(server)).toEqual([['PATCH /api/tasks/t-done/reopen', undefined]])
    })

    it.each([
      ['TASK_ALREADY_COMPLETED', '/tasks', 'Mark as done: Buy groceries', 't-groceries', 'complete', 'Nothing changed. It was already marked as done.'],
      ['TASK_NOT_COMPLETED', '/tasks?focus=t-done', PENDING, 't-done', 'reopen', 'Nothing changed. It was already pending.'],
    ])('says %s changed nothing', async (code, route, name, id, step, text) => {
      const { server, user } = await start(route)
      server.next[`PATCH /api/tasks/${id}/${step}`] = () => refused(409, code)
      await user.click(button(name))
      await toastSays(text)
      expect(sent(server).filter(([request]) => request.endsWith(step))).toHaveLength(1)
    })

    it.each([
      [404, 'TASK_NOT_FOUND', undefined, 'Not saved. That item no longer exists.'],
      [429, 'TOO_MANY_REQUESTS', { 'Retry-After': '7' }, 'Wait about 7 seconds'],
      [500, 'INTERNAL_ERROR', undefined, 'may or may not have been saved.'],
    ])('after %i %s says so and does not send again', async (status, code, headers, text) => {
      const { server, user } = await start()
      server.next[`PATCH ${GROCERIES}/complete`] = () => refused(status, code, headers)
      await user.click(button(DONE))
      await toastSays(text)
      expect(toast()).toHaveTextContent('"Buy groceries":')
      expect(sent(server).filter(([request]) => request.endsWith('/complete'))).toHaveLength(1)
    })

    it.each([
      ['takes too long', silent, { timeoutMs: 50 }],
      ['cannot be reached', offline, {}],
    ])('does not claim completion when the server %s', async (_name, reply, clientOptions) => {
      const { server, user } = await start('/tasks', { clientOptions })
      server.next[`PATCH ${GROCERIES}/complete`] = reply
      await user.click(button(DONE))
      await toastSays('may or may not have been saved.')
      expect(sent(server).filter(([request]) => request.endsWith('/complete'))).toHaveLength(1)
    })
  })

  describe('deleting and saving at the same time', () => {
    it('deletes after asking, and moves the focus to the heading', async () => {
      const { server, user } = await start()
      await user.click(button('Delete Buy groceries'))
      expect(sent(server)).toEqual([])
      await confirmWith(user, 'Delete')
      await waitFor(() => expect(row('t-groceries')).toBeNull())
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
      expect(sentPaths(server)).toEqual([`DELETE ${GROCERIES}`])
    })

    it('says why a delete failed', async () => {
      const { server, user } = await start()
      server.next[`DELETE ${GROCERIES}`] = () => refused(404, 'TASK_NOT_FOUND')
      await user.click(button('Delete Buy groceries'))
      await confirmWith(user, 'Delete')
      await toastSays('"Buy groceries": Not saved. That item no longer exists.')
    })

    it('holds every action of a task being saved, while another task and an appointment stay usable', async () => {
      const { server, user } = await start()
      server.next[`PATCH ${GROCERIES}/complete`] = silent
      await user.click(button(DONE))
      for (const name of [DONE, 'Edit Buy groceries', 'Delete Buy groceries']) {
        expect(button(name), name).toHaveAttribute('aria-disabled', 'true')
        await user.click(button(name))
        noDialog()
      }
      await waitFor(() => expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', `PATCH ${GROCERIES}/complete`]))

      expect(button('Mark as done: Pay school fees')).not.toHaveAttribute('aria-disabled')
      await user.click(button('Mark as done: Pay school fees'))
      await waitFor(() => expect(row('t-fees')).toBeNull())

      await openTab(user, /Appointments/)
      expect(button('Mark as done: Team meeting')).not.toHaveAttribute('aria-disabled')
    })

    it('waits while a new task is being saved', async () => {
      const { server, user } = await start()
      server.next['POST /api/tasks'] = silent
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      await user.keyboard('{Escape}')
      expect(sent(server)).toHaveLength(1)
      expect(screen.getAllByRole('button', { name: 'Add task' })[0]).toHaveAttribute('aria-disabled', 'true')
    })
  })

  describe('other places', () => {
    it('adds from Quick Add and goes to Tasks only then', async () => {
      const { server, user } = await start('/bills')
      const answer = held()
      server.next['POST /api/tasks'] = answer.reply
      await user.click(button('Quick Add'))
      await user.click(within(dialog()).getByRole('button', { name: 'Task' }))
      await fillNew(user)
      await submitNew(user)
      expect(screen.getByTestId('location')).toHaveTextContent('/bills')
      await answer.release(ok({}))
      await waitFor(noDialog)
      expect(screen.getByTestId('location')).toHaveTextContent('/tasks')
      expect(sent(server)).toEqual([['POST /api/tasks', NEW_TASK]])
    })

    it('finishes from Reminders once, and Undo reopens it', async () => {
      const { server, user } = await start('/reminders')
      const answer = held()
      server.next[`PATCH ${GROCERIES}/complete`] = answer.reply
      await user.click(reminderButton('Buy groceries'))
      expect(reminderButton('Buy groceries')).toHaveAttribute('aria-disabled', 'true')
      await user.click(reminderButton('Buy groceries'))
      await waitFor(() => expect(sentPaths(server)).toHaveLength(2)) // time zone, then the change

      server.set('task', 't-groceries', { completed: true, completedAt: '2026-11-24' })
      delete server.next[`PATCH ${GROCERIES}/complete`]
      await answer.release(ok({}))
      await toastSays('"Buy groceries" marked as done')
      await user.click(undoButton())
      await waitFor(() => expect(sentPaths(server)).toHaveLength(3))
      expect(sent(server)[2]).toEqual([`PATCH ${GROCERIES}/reopen`, undefined])
    })

    it('finishes from the Dashboard, and Undo reopens it', async () => {
      const { server, user } = await start('/')
      await user.click(button('Mark done: Buy groceries'))
      await toastSays('"Buy groceries" marked as done')
      await user.click(undoButton())
      await waitFor(() => expect(sentPaths(server)).toHaveLength(3))
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', `PATCH ${GROCERIES}/complete`, `PATCH ${GROCERIES}/reopen`])
    })

    it('says Undo did not happen while another change to the task is being saved', async () => {
      const { server, user } = await start('/')
      await user.click(button('Mark done: Buy groceries'))
      await toastSays('"Buy groceries" marked as done')
      server.next[`PATCH ${GROCERIES}`] = silent
      // The same task, changed from the Tasks page while the message is still showing
      await navigate('/tasks')
      await user.selectOptions(screen.getByLabelText('Filter by status'), 'all')
      await user.click(button('Edit Buy groceries'))
      await user.selectOptions(field(/Priority/), 'High')
      await saveChanges(user)
      server.fetch.mockClear()
      await user.click(undoButton())
      await toastSays('"Buy groceries": Not undone. This task is still being saved. You can reopen it from the Completed filter.')
      expect(sent(server)).toEqual([])
    })

    it('says so when Undo finds the task already pending', async () => {
      const { server, user } = await start('/')
      await user.click(button('Mark done: Buy groceries'))
      await toastSays('marked as done')
      server.next[`PATCH ${GROCERIES}/reopen`] = () => refused(409, 'TASK_NOT_COMPLETED')
      await user.click(undoButton())
      await toastSays('"Buy groceries": Nothing changed. It was already pending.')
    })

    it('offers no Undo when the change was saved but the reload failed', async () => {
      const { server, user } = await start('/reminders')
      server.next['GET /api/tasks'] = offline
      await user.click(reminderButton('Buy groceries'))
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Your change was saved'))
      expect(undoButton()).not.toBeInTheDocument()
    })
  })

  describe('sign-out and account switching', () => {
    it('cancels a completion on its way and sends nothing more', async () => {
      const { server, user } = await start()
      server.next[`PATCH ${GROCERIES}/complete`] = silent
      await user.click(button(DONE))
      await waitFor(() => expect(sentPaths(server)).toHaveLength(2))
      const [, init] = server.fetch.mock.calls.at(-1)
      await signOut(user)
      expect(init.signal.aborted).toBe(true)
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', `PATCH ${GROCERIES}/complete`, 'POST /api/auth/logout'])
      expect(toast()).toBeNull()
    })

    it('does not send the completion when sign-out begins during the time zone step', async () => {
      const { server, user } = await start()
      const zone = held()
      server.next['PATCH /api/auth/me'] = zone.reply
      await user.click(button(DONE))
      await signOut(user)
      await zone.release(ok({ user: {} }))
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', 'POST /api/auth/logout'])
    })

    it('does not finish or undo once sign-out has begun', async () => {
      const { server, user } = await start('/')
      await user.click(button('Mark done: Buy groceries'))
      await toastSays('marked as done')
      const logout = held()
      server.next['POST /api/auth/logout'] = logout.reply
      await user.click(button('Sign out'))
      await confirmWith(user, 'Sign out everywhere')
      server.fetch.mockClear()
      await user.click(button('Mark done: Team meeting'))
      await user.click(undoButton())
      expect(sent(server)).toEqual([])
      await logout.release(ok({}))
    })

    it('ignores a late answer after another account signed in, which sees only its own', async () => {
      const { server, user } = await start()
      const answer = held()
      server.next[`PATCH ${GROCERIES}/complete`] = answer.reply
      await user.click(button(DONE))
      await waitFor(() => expect(sentPaths(server)).toHaveLength(2))
      await signOut(user)
      await signInAsOther(server, user)
      await user.click(screen.getByRole('link', { name: /Tasks/ }))
      server.fetch.mockClear()

      await answer.release(ok({}))
      expect(server.fetch).not.toHaveBeenCalled()
      expect(toast()).toBeNull()
      expect(row(OTHERS_TASK.id)).toHaveTextContent('Ravi errand')
      expect(document.querySelectorAll('tr[data-item-id]')).toHaveLength(1)
      expect(button('Mark as done: Ravi errand')).not.toHaveAttribute('aria-disabled')
    })
  })
})

// ----- Due badges: worked out in the browser, from the browser's calendar date -----
const due = (id, deadline) => ({ id, title: id, priority: 'Low', deadline, completed: false, completedAt: null })
// Today is 24 November 2026.
const BOUNDARIES = [due('yesterday', '2026-11-23'), due('today', '2026-11-24'), due('day2', '2026-11-26'), due('day3', '2026-11-27')]
const EXPECTED = { yesterday: 'Overdue', today: 'Due soon', day2: 'Due soon', day3: 'Pending' }
const badge = (id) => row(id).querySelector('td[data-label="Deadline"] .badge')
const expectBadges = () => {
  for (const [id, text] of Object.entries(EXPECTED)) expect(badge(id), id).toHaveTextContent(text)
}

describe('due dates', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const times = ZONES.flatMap((zone) => [[zone, 0], [zone, 23]])

  it.each(times)('LocalStorage mode in %s at hour %i', (zone, hour) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    inZone(zone, () => {
      setNow(2026, 11, 24, hour, 30)
      renderApp('/tasks', { storage: storageFixture({ lifesync_tasks: BOUNDARIES }) })
      expectBadges()
    })
  })

  it('API mode uses the browser date, not the state the server sent', async () => {
    freezeToday()
    await start('/tasks', {
      setUp: (server) => {
        server.tasks = BOUNDARIES.map((t) => ({ ...t, dueState: 'completed', daysUntilDeadline: 999 }))
      },
    })
    expectBadges()
  })

  it('updates the badge at midnight without changing what is saved', async () => {
    vi.useFakeTimers()
    setNow(2026, 11, 24, 23, 59)
    renderApp('/tasks', { storage: storageFixture({ lifesync_tasks: [due('today', '2026-11-24')] }) })
    expect(badge('today')).toHaveTextContent('Due soon')
    const before = everythingSaved()

    await act(() => vi.advanceTimersByTimeAsync(2 * 60_000))
    expect(badge('today')).toHaveTextContent('Overdue')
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

  it('adds, finishes, reopens, edits and deletes at once, and calls no server', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    renderApp('/tasks')
    const stored = () => readStored('lifesync_tasks').at(-1)

    await openAdd(user)
    await fillNew(user)
    await submitNew(user)
    noDialog()
    expect(stored()).toEqual({ ...NEW_TASK, id: expect.any(String), completed: false, completedAt: null })

    await user.click(button('Mark as done: Pay rent'))
    expect(stored()).toMatchObject({ completed: true, completedAt: '2026-11-24' })
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'all')
    await user.click(button('Mark as pending: Pay rent'))
    expect(stored()).toMatchObject({ completed: false, completedAt: null })

    await user.click(button('Edit Pay rent'))
    await user.selectOptions(field(/Priority/), 'Low')
    await saveChanges(user)
    expect(stored().priority).toBe('Low')

    await user.click(button('Delete Pay rent'))
    await confirmWith(user, 'Delete')
    expect(readStored('lifesync_tasks')).toEqual(tasks)
    expect(readStored('lifesync_activity').slice(0, 5).map((e) => e.action)).toEqual([
      'deleted', 'updated', 'reopened', 'completed', 'added',
    ])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('finishes from Reminders and Undo toggles it back', async () => {
    const user = userEvent.setup()
    renderApp('/reminders')
    await user.click(reminderButton('Buy groceries'))
    expect(readStored('lifesync_tasks').find((t) => t.id === 't-groceries').completed).toBe(true)
    await user.click(undoButton())
    expect(readStored('lifesync_tasks').find((t) => t.id === 't-groceries').completed).toBe(false)
  })
})

// @vitest-environment jsdom
// Changing appointments from the screens: API mode against the stand-in backend of test/itemServer.jsx,
// then the date and time behaviour, then LocalStorage mode. Tasks are in taskWrites.test.jsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ok, refused, silent } from '../test/apiFixtures'
import { appointments, readStored, seedStorage, storageFixture } from '../test/fixtures'
import {
  OTHERS_APPOINTMENT, button, confirmWith, dialog, everythingSaved, field, held, invalid, navigate, noDialog, offline,
  openTab, reminderButton, row, sent, sentPaths, signInAsOther, signOut, start, toast, toastSays, undoButton,
} from '../test/itemServer'
import { freezeToday, renderApp } from '../test/render'
import { ZONES, setNow } from '../test/timezone'

const TEAM = '/api/appointments/a-team'
const DONE = 'Mark as done: Team meeting'
const NEW_APPOINTMENT = { title: 'Eye test', date: '2026-12-02', time: '16:45', location: 'Clinic' }
const APPOINTMENTS = /Appointments/

async function fillNew(user) {
  await user.type(field(/Appointment/), '  Eye test  ')
  fireEvent.change(field(/Date/), { target: { value: '2026-12-02' } })
  fireEvent.change(field(/Time/), { target: { value: '16:45' } })
  await user.type(field(/Location/), 'Clinic')
}
const submitNew = (user) => user.click(within(dialog()).getByRole('button', { name: 'Add appointment' }))
const saveChanges = (user) => user.click(within(dialog()).getByRole('button', { name: 'Save changes' }))
const openAdd = (user) => user.click(screen.getAllByRole('button', { name: 'Add appointment' })[0])
const onTab = async (route = '/tasks') => {
  const started = await start(route)
  await openTab(started.user, APPOINTMENTS)
  return started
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
    it('sends the new appointment once, and closes only when it is saved', async () => {
      const { server, user } = await onTab()
      const answer = held()
      server.next['POST /api/appointments'] = answer.reply
      await openAdd(user)
      await fillNew(user)
      const submit = within(dialog()).getByRole('button', { name: 'Add appointment' })
      await user.click(submit)
      await user.click(submit)
      await user.keyboard('{Escape}')
      expect(submit).toHaveTextContent('Saving…')
      expect(sent(server)).toEqual([['POST /api/appointments', NEW_APPOINTMENT]])

      server.appointments = [...server.appointments, { ...NEW_APPOINTMENT, id: 'a-eye', completed: false }]
      await answer.release(ok({}))
      await waitFor(noDialog)
      expect(row('a-eye')).toHaveTextContent('Eye test')
      expect(row('a-eye')).toHaveTextContent('4:45 pm')
      for (const url of ['/api/tasks', '/api/appointments', '/api/bills', '/api/activity']) {
        expect(server.fetch.mock.calls.filter(([u, init]) => u === url && init.method === 'GET'), url).toHaveLength(1)
      }
    })

    it('sends only what was changed', async () => {
      const { server, user } = await onTab()
      await user.click(button('Edit Team meeting'))
      fireEvent.change(field(/Time/), { target: { value: '16:00' } })
      await saveChanges(user)
      await waitFor(noDialog)
      expect(sent(server)).toEqual([[`PATCH ${TEAM}`, { time: '16:00' }]])
      expect(row('a-team')).toHaveTextContent('4:00 pm')
    })

    it('sends nothing when nothing was changed', async () => {
      const { server, user } = await onTab()
      await user.click(button('Edit Team meeting'))
      await saveChanges(user)
      await waitFor(noDialog)
      expect(sent(server)).toEqual([])
    })

    it('clears a location by sending an empty one', async () => {
      const { server, user } = await onTab()
      await user.click(button('Edit Team meeting'))
      await user.clear(field(/Location/))
      await saveChanges(user)
      await waitFor(noDialog)
      expect(sent(server)).toEqual([[`PATCH ${TEAM}`, { location: '' }]])
    })

    it('keeps the form rules, and the location is optional', async () => {
      const { server, user } = await onTab()
      await openAdd(user)
      await submitNew(user)
      for (const text of ['Appointment is required', 'Date is required', 'Time is required']) {
        expect(within(dialog()).getByText(text)).toBeInTheDocument()
      }
      expect(within(dialog()).queryByText('Location is required')).not.toBeInTheDocument()
      expect(field(/Appointment/)).toHaveAttribute('maxLength', '100')
      expect(field(/Location/)).toHaveAttribute('maxLength', '100')
      expect(sent(server)).toEqual([])
    })

    it.each([
      ['title', /Appointment/],
      ['date', /Date/],
      ['time', /Time/],
      ['location', /Location/],
    ])('shows a server error for %s beside the field and keeps what was typed', async (name, label) => {
      const { server, user } = await onTab()
      server.next['POST /api/appointments'] = invalid({ [name]: 'Refused by the server' })
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      expect(await within(dialog()).findByText('Refused by the server')).toBeInTheDocument()
      expect(field(label)).toHaveFocus()
      expect(field(/Appointment/)).toHaveValue('Eye test')
    })

    it.each([
      [404, 'APPOINTMENT_NOT_FOUND', undefined, 'That item no longer exists.'],
      [409, 'RECORD_LIMIT_REACHED', undefined, 'reached its record limit.'],
      [429, 'TOO_MANY_REQUESTS', { 'Retry-After': '20' }, 'Wait about 20 seconds'],
      [500, 'INTERNAL_ERROR', undefined, 'may or may not have been saved.'],
    ])('after %i %s keeps the form open and does not send again', async (status, code, headers, text) => {
      const { server, user } = await onTab()
      server.next['POST /api/appointments'] = () => refused(status, code, headers)
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      expect(await within(dialog()).findByRole('alert')).toHaveTextContent(text)
      expect(field(/Appointment/)).toHaveValue('Eye test')
      expect(sent(server)).toHaveLength(1)
    })

    it('says the save worked when only the reload fails, and locks until Retry', async () => {
      const { server, user } = await onTab()
      server.next['GET /api/appointments'] = offline
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      await waitFor(noDialog)
      expect(screen.getByRole('alert')).toHaveTextContent('Your change was saved')
      for (const name of [DONE, 'Edit Team meeting', 'Delete Team meeting', 'Add appointment', 'Quick Add']) {
        expect(button(name), name).toBeDisabled()
      }

      delete server.next['GET /api/appointments']
      await user.click(button('Retry'))
      await openTab(user, APPOINTMENTS)
      await waitFor(() => expect(row('a-new')).toHaveTextContent('Eye test'))
      expect(button(DONE)).toBeEnabled()
      expect(sent(server)).toHaveLength(1)
    })

    it('says in a message that a save failed after the user left the page', async () => {
      const { server, user } = await onTab()
      const answer = held()
      server.next['POST /api/appointments'] = answer.reply
      await openAdd(user)
      await fillNew(user)
      await submitNew(user)
      await navigate('/bills')
      await answer.release(refused(409, 'RECORD_LIMIT_REACHED'))
      await toastSays('"Eye test": Not saved. Your account has reached its record limit.')
    })
  })

  describe('finishing and reopening', () => {
    it('finishes the appointment once without saving a time zone, and moves the focus to the heading', async () => {
      const { server, user } = await onTab()
      const answer = held()
      server.next[`PATCH ${TEAM}/complete`] = answer.reply
      await user.click(button(DONE))
      await user.click(button(DONE))
      expect(button(DONE)).toHaveAttribute('aria-disabled', 'true')
      expect(sent(server)).toEqual([[`PATCH ${TEAM}/complete`, undefined]])
      expect(toast()).toBeNull()

      delete server.next[`PATCH ${TEAM}/complete`]
      server.set('appointment', 'a-team', { completed: true })
      await answer.release(ok({}))
      await waitFor(() => expect(row('a-team')).toBeNull())
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
      expect(sent(server)).toHaveLength(1)
    })

    it('reopens a finished appointment from the Completed filter', async () => {
      const { server, user } = await start('/tasks', { setUp: (s) => s.set('appointment', 'a-team', { completed: true }) })
      await openTab(user, APPOINTMENTS)
      await user.selectOptions(screen.getByLabelText('Filter by status'), 'completed')
      await user.click(button('Mark as pending: Team meeting'))
      await waitFor(() => expect(row('a-team')).toBeNull())
      expect(sent(server)).toEqual([[`PATCH ${TEAM}/reopen`, undefined]])
    })

    it.each([
      ['APPOINTMENT_ALREADY_COMPLETED', 'complete', 'Nothing changed. It was already marked as done.'],
      ['APPOINTMENT_NOT_COMPLETED', 'reopen', 'Nothing changed. It was already pending.'],
    ])('says %s changed nothing', async (code, step, text) => {
      const completed = step === 'reopen'
      const { server, user } = await start('/tasks', { setUp: (s) => s.set('appointment', 'a-team', { completed }) })
      await openTab(user, APPOINTMENTS)
      await user.selectOptions(screen.getByLabelText('Filter by status'), 'all')
      server.next[`PATCH ${TEAM}/${step}`] = () => refused(409, code)
      await user.click(button(completed ? 'Mark as pending: Team meeting' : DONE))
      await toastSays(text)
      expect(sent(server)).toHaveLength(1)
    })

    it.each([
      [404, 'APPOINTMENT_NOT_FOUND', undefined, 'Not saved. That item no longer exists.'],
      [429, 'TOO_MANY_REQUESTS', { 'Retry-After': '7' }, 'Wait about 7 seconds'],
      [500, 'INTERNAL_ERROR', undefined, 'may or may not have been saved.'],
    ])('after %i %s says so and does not send again', async (status, code, headers, text) => {
      const { server, user } = await onTab()
      server.next[`PATCH ${TEAM}/complete`] = () => refused(status, code, headers)
      await user.click(button(DONE))
      await toastSays(text)
      expect(toast()).toHaveTextContent('"Team meeting":')
      expect(sent(server)).toHaveLength(1)
    })

    it('does not claim completion when the server takes too long', async () => {
      const { server, user } = await start('/tasks', { clientOptions: { timeoutMs: 50 } })
      await openTab(user, APPOINTMENTS)
      server.next[`PATCH ${TEAM}/complete`] = silent
      await user.click(button(DONE))
      await toastSays('may or may not have been saved.')
      expect(sent(server)).toHaveLength(1)
    })
  })

  describe('deleting and saving at the same time', () => {
    it('deletes after asking, and moves the focus to the heading', async () => {
      const { server, user } = await onTab()
      await user.click(button('Delete Team meeting'))
      expect(sent(server)).toEqual([])
      await confirmWith(user, 'Delete')
      await waitFor(() => expect(row('a-team')).toBeNull())
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
      expect(sentPaths(server)).toEqual([`DELETE ${TEAM}`])
    })

    it('says why a delete failed', async () => {
      const { server, user } = await onTab()
      server.next[`DELETE ${TEAM}`] = () => refused(404, 'APPOINTMENT_NOT_FOUND')
      await user.click(button('Delete Team meeting'))
      await confirmWith(user, 'Delete')
      await toastSays('"Team meeting": Not saved. That item no longer exists.')
    })

    it('holds one appointment being saved, while another appointment and a task stay usable', async () => {
      const { server, user } = await onTab()
      server.next[`PATCH ${TEAM}/complete`] = silent
      await user.click(button(DONE))
      for (const name of [DONE, 'Edit Team meeting', 'Delete Team meeting']) {
        expect(button(name), name).toHaveAttribute('aria-disabled', 'true')
        await user.click(button(name))
        noDialog()
      }
      expect(sent(server)).toHaveLength(1)

      await user.click(button('Mark as done: Dentist check-up'))
      await waitFor(() => expect(row('a-dentist')).toBeNull())
      expect(sentPaths(server)).toEqual([`PATCH ${TEAM}/complete`, 'PATCH /api/appointments/a-dentist/complete'])

      await openTab(user, /^Tasks/)
      expect(button('Mark as done: Buy groceries')).not.toHaveAttribute('aria-disabled')
    })

    it('saves a task and an appointment of the same id apart', async () => {
      const { server, user } = await start('/tasks', {
        setUp: (s) => {
          s.set('appointment', 'a-team', { id: 'same' })
          s.set('task', 't-groceries', { id: 'same' })
        },
      })
      server.next['PATCH /api/tasks/same/complete'] = silent
      await user.click(button('Mark as done: Buy groceries'))
      await openTab(user, APPOINTMENTS)
      expect(button(DONE)).not.toHaveAttribute('aria-disabled')
    })
  })

  describe('other places', () => {
    it('adds from Quick Add and goes to the Tasks page only then', async () => {
      const { server, user } = await start('/bills')
      const answer = held()
      server.next['POST /api/appointments'] = answer.reply
      await user.click(button('Quick Add'))
      await user.click(within(dialog()).getByRole('button', { name: 'Appointment' }))
      await fillNew(user)
      await submitNew(user)
      expect(screen.getByTestId('location')).toHaveTextContent('/bills')
      await answer.release(ok({}))
      await waitFor(noDialog)
      expect(screen.getByTestId('location')).toHaveTextContent('/tasks')
      expect(sent(server)).toEqual([['POST /api/appointments', NEW_APPOINTMENT]])
    })

    it('finishes from Reminders once, and Undo reopens it', async () => {
      const { server, user } = await start('/reminders')
      const answer = held()
      server.next[`PATCH ${TEAM}/complete`] = answer.reply
      await user.click(reminderButton('Team meeting'))
      expect(reminderButton('Team meeting')).toHaveAttribute('aria-disabled', 'true')
      await user.click(reminderButton('Team meeting'))
      expect(sent(server)).toHaveLength(1)

      server.set('appointment', 'a-team', { completed: true })
      delete server.next[`PATCH ${TEAM}/complete`]
      await answer.release(ok({}))
      await toastSays('"Team meeting" marked as done')
      await user.click(undoButton())
      await waitFor(() => expect(sent(server)).toHaveLength(2))
      expect(sent(server)[1]).toEqual([`PATCH ${TEAM}/reopen`, undefined])
    })

    it('finishes from the Dashboard, and Undo reopens it', async () => {
      const { server, user } = await start('/')
      await user.click(button('Mark done: Team meeting'))
      await toastSays('"Team meeting" marked as done')
      await user.click(undoButton())
      await waitFor(() => expect(sent(server)).toHaveLength(2))
      expect(sentPaths(server)).toEqual([`PATCH ${TEAM}/complete`, `PATCH ${TEAM}/reopen`])
    })

    it('says Undo did not happen while another change to the appointment is being saved', async () => {
      const { server, user } = await start('/')
      await user.click(button('Mark done: Team meeting'))
      await toastSays('"Team meeting" marked as done')
      server.next[`PATCH ${TEAM}`] = silent
      await navigate('/tasks')
      await openTab(user, APPOINTMENTS)
      await user.selectOptions(screen.getByLabelText('Filter by status'), 'all')
      await user.click(button('Edit Team meeting'))
      fireEvent.change(field(/Time/), { target: { value: '17:00' } })
      await saveChanges(user)
      server.fetch.mockClear()
      await user.click(undoButton())
      await toastSays('"Team meeting": Not undone. This appointment is still being saved. You can reopen it from the Completed filter.')
      expect(sent(server)).toEqual([])
    })

    it('offers no Undo when the change was saved but the reload failed', async () => {
      const { server, user } = await start('/reminders')
      server.next['GET /api/appointments'] = offline
      await user.click(reminderButton('Team meeting'))
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Your change was saved'))
      expect(undoButton()).not.toBeInTheDocument()
    })
  })

  describe('sign-out and account switching', () => {
    it('cancels a completion on its way and sends nothing more', async () => {
      const { server, user } = await onTab()
      server.next[`PATCH ${TEAM}/complete`] = silent
      await user.click(button(DONE))
      const [, init] = server.fetch.mock.calls.at(-1)
      await signOut(user)
      expect(init.signal.aborted).toBe(true)
      expect(sentPaths(server)).toEqual([`PATCH ${TEAM}/complete`, 'POST /api/auth/logout'])
      expect(toast()).toBeNull()
    })

    it('ignores a late answer after another account signed in, which sees only its own', async () => {
      const { server, user } = await onTab()
      const answer = held()
      server.next[`PATCH ${TEAM}/complete`] = answer.reply
      await user.click(button(DONE))
      await signOut(user)
      await signInAsOther(server, user)
      await user.click(screen.getByRole('link', { name: /Tasks/ }))
      await openTab(user, APPOINTMENTS)
      server.fetch.mockClear()

      await answer.release(ok({}))
      expect(server.fetch).not.toHaveBeenCalled()
      expect(toast()).toBeNull()
      expect(row(OTHERS_APPOINTMENT.id)).toHaveTextContent('Ravi checkup')
      expect(document.querySelectorAll('tr[data-item-id]')).toHaveLength(1)
      expect(button('Mark as done: Ravi checkup')).not.toHaveAttribute('aria-disabled')
    })
  })

  it('leaves nothing on the Reminders and Activity pages locked', async () => {
    const { server } = await start('/reminders')
    for (const select of screen.getAllByRole('combobox', { name: /Snooze duration/ })) expect(select).toBeEnabled()
    await navigate('/activity')
    expect(button('Clear history')).toBeEnabled()
    expect(sent(server)).toEqual([]) // only looking: their changes are tested in reminderWrites and activityWrites
  })
})

// ----- Dates and times: worked out in the browser, from the browser's calendar date -----
const appointment = (id, date, time = '09:00') => ({ id, title: id, date, time, location: '', completed: false })
// Today is 24 November 2026, 10:00. An appointment is overdue by its date only, never its time.
const BOUNDARIES = [
  appointment('yesterday', '2026-11-23'),
  appointment('earlier', '2026-11-24', '00:01'),
  appointment('later', '2026-11-24', '23:59'),
  appointment('day3', '2026-11-27'),
]
const EXPECTED = { yesterday: 'Overdue', earlier: 'Due soon', later: 'Due soon', day3: 'Pending' }
const badge = (id) => row(id).querySelector('td[data-label="Date & time"] .badge')
const expectBadges = () => {
  for (const [id, text] of Object.entries(EXPECTED)) expect(badge(id), id).toHaveTextContent(text)
}

describe('dates and times', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const times = ZONES.flatMap((zone) => [[zone, 0], [zone, 23]])

  it.each(times)('LocalStorage mode in %s at hour %i', async (zone, hour) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // The zone stays set until the end of the test: inZone() would put it back at the first await.
    const previous = process.env.TZ
    process.env.TZ = zone
    try {
      setNow(2026, 11, 24, hour, 30)
      const user = userEvent.setup()
      renderApp('/tasks', { storage: storageFixture({ lifesync_appointments: BOUNDARIES }) })
      await user.click(screen.getByRole('tab', { name: APPOINTMENTS }))
      await user.selectOptions(screen.getByLabelText('Filter by status'), 'all')
      expectBadges()
    } finally {
      if (previous === undefined) delete process.env.TZ
      else process.env.TZ = previous
    }
  })

  it('API mode uses the browser date, not the state the server sent', async () => {
    freezeToday()
    const { user } = await start('/tasks', {
      setUp: (server) => {
        server.appointments = BOUNDARIES.map((a) => ({ ...a, dueState: 'completed', daysUntilDate: 999 }))
      },
    })
    await openTab(user, APPOINTMENTS)
    expectBadges()
  })

  it('shows the time as saved, in 12-hour form', async () => {
    freezeToday()
    const { user } = await start('/tasks', {
      setUp: (s) => (s.appointments = [appointment('midnight', '2026-11-25', '00:00'), appointment('last', '2026-11-25', '23:59')]),
    })
    await openTab(user, APPOINTMENTS)
    expect(row('midnight')).toHaveTextContent('12:00 am')
    expect(row('last')).toHaveTextContent('11:59 pm')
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
    await openTab(user, APPOINTMENTS)
    const stored = () => readStored('lifesync_appointments').at(-1)

    await openAdd(user)
    await fillNew(user)
    await submitNew(user)
    noDialog()
    expect(stored()).toEqual({ ...NEW_APPOINTMENT, id: expect.any(String), completed: false })

    await user.click(button('Mark as done: Eye test'))
    expect(stored().completed).toBe(true)
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'all')
    await user.click(button('Mark as pending: Eye test'))
    expect(stored().completed).toBe(false)

    await user.click(button('Edit Eye test'))
    fireEvent.change(field(/Time/), { target: { value: '08:15' } })
    await saveChanges(user)
    expect(stored().time).toBe('08:15')

    await user.click(button('Delete Eye test'))
    await confirmWith(user, 'Delete')
    expect(readStored('lifesync_appointments')).toEqual(appointments)
    expect(readStored('lifesync_activity').slice(0, 5).map((e) => e.action)).toEqual([
      'deleted', 'updated', 'reopened', 'completed', 'added',
    ])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('finishes from Reminders and Undo toggles it back', async () => {
    const user = userEvent.setup()
    renderApp('/reminders')
    await user.click(reminderButton('Team meeting'))
    expect(readStored('lifesync_appointments').find((a) => a.id === 'a-team').completed).toBe(true)
    await user.click(undoButton())
    expect(readStored('lifesync_appointments').find((a) => a.id === 'a-team').completed).toBe(false)
  })
})

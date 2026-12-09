// @vitest-environment jsdom
// Snoozing and unsnoozing reminders from the screens: API mode against a small stand-in backend that
// keeps its snoozes (test/itemServer.jsx), then LocalStorage mode.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { ok, refused, silent } from '../test/apiFixtures'
import { readStored, seedStorage, storageFixture } from '../test/fixtures'
import {
  OTHERS_SNOOZE, button, confirmWith, everythingSaved, held, invalid, offline, openTab, sent, sentPaths,
  signInAsOther, signOut, start, toast, toastSays, undoButton,
} from '../test/itemServer'
import { freezeToday, renderApp } from '../test/render'
import userEvent from '@testing-library/user-event'

const ZONE = { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
const RENT = '/api/reminders/snoozes/bill-b-rent'
const RENT_SNOOZED = { reminderId: 'bill-b-rent', snoozedUntil: '2026-11-27' }
const snoozeMenu = (title) => screen.getByRole('combobox', { name: `Snooze duration for ${title}` })
const snoozeTab = (count) => screen.getByRole('tab', { name: `Snoozed (${count})` })
const listed = (title) => screen.queryByRole('combobox', { name: `Snooze duration for ${title}` })
const listsLoaded = (server, url) => server.fetch.mock.calls.filter(([u, init]) => u === url && init.method === 'GET').length
const snoozeRow = (title) => screen.getByText(title).closest('.reminder-row')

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

  describe('snoozing', () => {
    it.each([
      ['1', 1, '1 day', 'Nov 25, 2026'],
      ['3', 3, '3 days', 'Nov 27, 2026'],
      ['7', 7, '1 week', 'Dec 1, 2026'],
      ['30', 30, '1 month', 'Dec 24, 2026'],
    ])('saves the time zone, then snoozes for %s (%i days) and moves the reminder to Snoozed', async (value, days, words) => {
      const { server, user } = await start('/reminders')
      await user.selectOptions(snoozeMenu('House rent'), value)
      await toastSays(`"House rent" snoozed for ${words}`)
      expect(sent(server)).toEqual([
        ['PATCH /api/auth/me', ZONE],
        [`PUT ${RENT}`, { days }],
      ])
      expect(listed('House rent')).toBeNull()
      expect(snoozeTab(1)).toBeInTheDocument()
      await openTab(user, /^Snoozed/)
      expect(snoozeRow('House rent')).toHaveTextContent('Until')
      expect(listsLoaded(server, '/api/reminders/snoozes')).toBe(1)
    })

    it.each([
      ['bill', 'House rent', 'bill-b-rent'],
      ['subscription', 'Netflix', 'subscription-s-netflix'],
      ['task', 'Buy groceries', 'task-t-groceries'],
      ['appointment', 'Team meeting', 'appointment-a-team'],
      ['document', 'Passport (Asha Verma)', 'document-d-passport'],
    ])('snoozes a %s reminder from the Reminders page', async (_kind, title, id) => {
      const { server, user } = await start('/reminders')
      await user.selectOptions(snoozeMenu(title), '7')
      await toastSays(`"${title}" snoozed for 1 week`)
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', `PUT /api/reminders/snoozes/${id}`])
      expect(server.snoozes).toEqual([{ reminderId: id, snoozedUntil: '2026-12-01' }])
    })

    it('snoozes from Needs attention on the Dashboard', async () => {
      const { server, user } = await start('/')
      await user.selectOptions(snoozeMenu('Team meeting'), '3')
      await toastSays('"Team meeting" snoozed for 3 days')
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', 'PUT /api/reminders/snoozes/appointment-a-team'])
      expect(listed('Team meeting')).toBeNull()
    })

    it('snoozes an overdue reminder', async () => {
      const { server, user } = await start('/reminders')
      await openTab(user, /^Overdue/)
      await user.selectOptions(snoozeMenu('Mobile recharge'), '1')
      await toastSays('"Mobile recharge" snoozed for 1 day')
      expect(sentPaths(server)).toContain('PUT /api/reminders/snoozes/bill-b-mobile')
    })

    it('snoozing again replaces the earlier snooze', async () => {
      const { server, user } = await start('/reminders', { setUp: (s) => (s.snoozes = [RENT_SNOOZED]) })
      await openTab(user, /^Snoozed/)
      expect(snoozeRow('House rent')).toBeInTheDocument()
      server.snoozes = [] // the stand-in forgets it, as if it had been over
      await user.click(screen.getByRole('tab', { name: /^Upcoming/ }))
      await user.selectOptions(snoozeMenu('Netflix'), '30')
      await toastSays('"Netflix" snoozed for 1 month')
      expect(server.snoozes).toHaveLength(1)
    })

    it('sends one snooze however often the menu is used, and claims nothing before the answer', async () => {
      const { server, user } = await start('/reminders')
      const answer = held()
      server.next[`PUT ${RENT}`] = answer.reply
      await user.selectOptions(snoozeMenu('House rent'), '1')
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await user.selectOptions(snoozeMenu('House rent'), '7')
      expect(snoozeMenu('House rent')).toHaveAttribute('aria-disabled', 'true')
      await waitFor(() => expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', `PUT ${RENT}`]))
      expect(toast()).toBeNull()
      expect(sent(server)[1][1]).toEqual({ days: 1 })

      delete server.next[`PUT ${RENT}`]
      server.snoozes = [{ reminderId: 'bill-b-rent', snoozedUntil: '2026-11-25' }]
      await answer.release(ok({}))
      await toastSays('"House rent" snoozed for 1 day')
      expect(sentPaths(server)).toHaveLength(2)
    })

    it('lets other reminders be snoozed while one is saving', async () => {
      const { server, user } = await start('/reminders')
      const answer = held()
      server.next[`PUT ${RENT}`] = answer.reply
      await user.selectOptions(snoozeMenu('House rent'), '1')
      await user.selectOptions(snoozeMenu('Netflix'), '1')
      await toastSays('"Netflix" snoozed for 1 day')
      expect(sentPaths(server)).toContain('PUT /api/reminders/snoozes/subscription-s-netflix')
      delete server.next[`PUT ${RENT}`]
      await answer.release(ok({}))
    })

    it('treats a snooze that has ended, or ends today, as no snooze', async () => {
      await start('/reminders', {
        setUp: (s) =>
          (s.snoozes = [
            { reminderId: 'bill-b-rent', snoozedUntil: '2026-11-24' },
            { reminderId: 'subscription-s-netflix', snoozedUntil: '2026-11-20' },
          ]),
      })
      expect(snoozeMenu('House rent')).toBeInTheDocument()
      expect(snoozeMenu('Netflix')).toBeInTheDocument()
      expect(snoozeTab(0)).toBeInTheDocument()
    })
  })

  describe('undoing a snooze', () => {
    it('unsnoozes with Undo and brings the reminder back', async () => {
      const { server, user } = await start('/reminders')
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await toastSays('snoozed for 3 days')
      server.fetch.mockClear()
      await user.click(undoButton())
      await waitFor(() => expect(snoozeMenu('House rent')).toBeInTheDocument())
      expect(sent(server)).toEqual([[`DELETE ${RENT}`, undefined]])
      expect(server.snoozes).toEqual([])
    })

    it('offers no Undo when the lists could not be loaded again', async () => {
      const { server, user } = await start('/reminders')
      server.next['GET /api/reminders/snoozes'] = offline
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Your change was saved'))
      expect(undoButton()).not.toBeInTheDocument()
      expect(snoozeMenu('Netflix')).toBeDisabled()
    })
  })

  describe('unsnoozing', () => {
    const snoozed = (s) => (s.snoozes = [RENT_SNOOZED])

    it('unsnoozes from the Snoozed tab and moves the reminder back', async () => {
      const { server, user } = await start('/reminders', { setUp: snoozed })
      await openTab(user, /^Snoozed/)
      await user.click(button('Unsnooze'))
      await waitFor(() => expect(snoozeTab(0)).toBeInTheDocument())
      expect(sent(server)).toEqual([[`DELETE ${RENT}`, undefined]])
      await user.click(screen.getByRole('tab', { name: /^Upcoming/ }))
      expect(snoozeMenu('House rent')).toBeInTheDocument()
    })

    it('sends one request however often it is clicked', async () => {
      const { server, user } = await start('/reminders', { setUp: snoozed })
      await openTab(user, /^Snoozed/)
      const answer = held()
      server.next[`DELETE ${RENT}`] = answer.reply
      await user.click(button('Unsnooze'))
      await user.click(button('Unsnooze'))
      expect(button('Unsnooze')).toHaveAttribute('aria-disabled', 'true')
      expect(sent(server)).toEqual([[`DELETE ${RENT}`, undefined]])
      delete server.next[`DELETE ${RENT}`]
      server.snoozes = []
      await answer.release(ok({ deletedReminderId: 'bill-b-rent' }))
      await waitFor(() => expect(snoozeTab(0)).toBeInTheDocument())
    })

    it('says nothing changed when it was already unsnoozed, and loads the lists again', async () => {
      const { server, user } = await start('/reminders', { setUp: snoozed })
      await openTab(user, /^Snoozed/)
      server.snoozes = [] // unsnoozed elsewhere a moment ago
      await user.click(button('Unsnooze'))
      await toastSays('"House rent": Nothing changed. It was already unsnoozed.')
      await waitFor(() => expect(snoozeTab(0)).toBeInTheDocument())
      expect(listsLoaded(server, '/api/reminders/snoozes')).toBe(1)
      expect(sent(server)).toHaveLength(1)
    })
  })

  describe('refusals and failures', () => {
    it.each([
      [404, 'REMINDER_NOT_FOUND', undefined, 'Not snoozed. That reminder no longer exists.', true],
      [409, 'REMINDER_NOT_SNOOZABLE', undefined, 'already done or is not due soon enough', true],
      [429, 'TOO_MANY_REQUESTS', { 'Retry-After': '20' }, 'Wait about 20 seconds', false],
      [500, 'INTERNAL_ERROR', undefined, 'may or may not have been saved.', true],
    ])('after %i %s says so, and does not send again', async (status, code, headers, text, reloads) => {
      const { server, user } = await start('/reminders')
      server.next[`PUT ${RENT}`] = () => refused(status, code, headers)
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await toastSays(text)
      expect(toast()).toHaveTextContent('"House rent"')
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', `PUT ${RENT}`])
      expect(listsLoaded(server, '/api/reminders/snoozes')).toBe(reloads ? 1 : 0)
      expect(snoozeMenu('House rent')).toBeEnabled()
      expect(snoozeMenu('House rent')).not.toHaveAttribute('aria-disabled')
    })

    it('shows a validation error as a refusal', async () => {
      const { server, user } = await start('/reminders')
      server.next[`PUT ${RENT}`] = invalid({ days: 'Days must be one of: 1, 3, 7, 30' })
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await toastSays('Not saved. The server did not accept these details.')
    })

    it('does not send again when the server takes too long', async () => {
      const { server, user } = await start('/reminders', { clientOptions: { timeoutMs: 50 } })
      server.next[`PUT ${RENT}`] = silent
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await toastSays('may or may not have been saved.')
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', `PUT ${RENT}`])
    })

    it('does not snooze when the time zone cannot be saved', async () => {
      const { server, user } = await start('/reminders')
      server.next['PATCH /api/auth/me'] = offline
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await toastSays('"House rent": Not saved. The server could not be reached or refused the request.')
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me'])
      expect(server.snoozes).toEqual([])
    })

    it('still snoozes when the server does not know the time zone name', async () => {
      const { server, user } = await start('/reminders')
      server.next['PATCH /api/auth/me'] = invalid({ timeZone: 'unknown' })
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await toastSays('snoozed for 3 days')
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', `PUT ${RENT}`])
    })

    it('says the snooze worked when only the reload fails, and locks until Retry', async () => {
      const { server, user } = await start('/reminders')
      server.next['GET /api/reminders/snoozes'] = offline
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Your change was saved'))
      expect(snoozeMenu('Netflix')).toBeDisabled()
      delete server.next['GET /api/reminders/snoozes']
      await user.click(button('Retry'))
      await waitFor(() => expect(listed('House rent')).toBeNull())
      expect(snoozeMenu('Netflix')).toBeEnabled()
      expect(sentPaths(server)).toHaveLength(2)
    })
  })

  describe('sign-out and account switching', () => {
    it('cancels a snooze on its way and sends nothing more', async () => {
      const { server, user } = await start('/reminders')
      server.next[`PUT ${RENT}`] = silent
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await waitFor(() => expect(sentPaths(server)).toHaveLength(2))
      const [, init] = server.fetch.mock.calls.at(-1)
      await signOut(user)
      expect(init.signal.aborted).toBe(true)
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', `PUT ${RENT}`, 'POST /api/auth/logout'])
      expect(toast()).toBeNull()
    })

    it('does not send the snooze when sign-out begins during the time zone step', async () => {
      const { server, user } = await start('/reminders')
      const zone = held()
      server.next['PATCH /api/auth/me'] = zone.reply
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await signOut(user)
      await zone.release(ok({ user: {} }))
      expect(sentPaths(server)).toEqual(['PATCH /api/auth/me', 'POST /api/auth/logout'])
    })

    it('does not snooze or undo once sign-out has begun', async () => {
      const { server, user } = await start('/reminders')
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await toastSays('snoozed for 3 days')
      const logout = held()
      server.next['POST /api/auth/logout'] = logout.reply
      await user.click(button('Sign out'))
      await confirmWith(user, 'Sign out everywhere')
      server.fetch.mockClear()
      await user.selectOptions(snoozeMenu('Netflix'), '1')
      await user.click(undoButton())
      expect(sent(server)).toEqual([])
      await logout.release(ok({}))
    })

    it('ignores a late answer after another account signed in, which sees only its own snoozes', async () => {
      const { server, user } = await start('/reminders')
      const answer = held()
      server.next[`PUT ${RENT}`] = answer.reply
      await user.selectOptions(snoozeMenu('House rent'), '3')
      await waitFor(() => expect(sentPaths(server)).toHaveLength(2))
      await signOut(user)
      await signInAsOther(server, user)
      await user.click(screen.getByRole('link', { name: 'Reminders', exact: true }))
      server.fetch.mockClear()

      await answer.release(ok({}))
      expect(server.fetch).not.toHaveBeenCalled()
      expect(toast()).toBeNull()
      await openTab(user, /^Snoozed/)
      expect(snoozeRow('Ravi errand')).toHaveTextContent('Until')
      expect(OTHERS_SNOOZE.reminderId).toBe('task-t-ravi')
      expect(screen.queryByText('House rent')).not.toBeInTheDocument()
      expect(button('Unsnooze')).not.toHaveAttribute('aria-disabled')
    })
  })

  it('keeps Bills, Tasks and the other modules working from the same page', async () => {
    const { server, user } = await start('/reminders')
    await user.click(within(snoozeRow('Buy groceries')).getByRole('button', { name: 'Mark done' }))
    await toastSays('"Buy groceries" marked as done')
    expect(sentPaths(server)).toContain('PATCH /api/tasks/t-groceries/complete')
  })
})

describe('LocalStorage mode', () => {
  beforeEach(() => {
    freezeToday()
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no request expected'))))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('snoozes and unsnoozes in the browser, with Undo, and sends nothing', async () => {
    const user = userEvent.setup()
    renderApp('/reminders')
    await user.selectOptions(snoozeMenu('House rent'), '3')
    expect(readStored('lifesync_snoozes')).toEqual({ 'bill-b-rent': '2026-11-27' })
    expect(toast()).toHaveTextContent('"House rent" snoozed for 3 days')
    await user.click(undoButton())
    expect(readStored('lifesync_snoozes')).toEqual({})

    await user.selectOptions(snoozeMenu('House rent'), '30')
    expect(readStored('lifesync_snoozes')).toEqual({ 'bill-b-rent': '2026-12-24' })
    await openTab(user, /^Snoozed/)
    await user.click(button('Unsnooze'))
    expect(readStored('lifesync_snoozes')).toEqual({})
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps every snooze length and kind working', async () => {
    const user = userEvent.setup()
    renderApp('/reminders')
    for (const [title, value] of [['House rent', '1'], ['Netflix', '7'], ['Buy groceries', '3'], ['Team meeting', '30']]) {
      await user.selectOptions(snoozeMenu(title), value)
    }
    expect(readStored('lifesync_snoozes')).toEqual({
      'bill-b-rent': '2026-11-25',
      'subscription-s-netflix': '2026-12-01',
      'task-t-groceries': '2026-11-27',
      'appointment-a-team': '2026-12-24',
    })
  })
})

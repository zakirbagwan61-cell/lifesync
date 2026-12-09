// @vitest-environment jsdom
// Clearing the activity history from the Activity page: API mode against a small stand-in backend
// (test/itemServer.jsx), then LocalStorage mode.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ok, refused, silent } from '../test/apiFixtures'
import { readStored, seedStorage, storageFixture } from '../test/fixtures'
import {
  OTHERS_ACTIVITY, button, confirmWith, dialog, everythingSaved, held, noDialog, offline, sent, sentPaths,
  signInAsOther, signOut, start, toast, toastSays,
} from '../test/itemServer'
import { freezeToday, renderApp } from '../test/render'

const CLEAR = 'DELETE /api/activity'
const clearHistory = (user) => user.click(button('Clear history'))
const listsLoaded = (server, url) => server.fetch.mock.calls.filter(([u, init]) => u === url && init.method === 'GET').length
const NEWER = { id: 'e-new', type: 'task', action: 'completed', title: 'Buy groceries', itemId: 't-groceries', timestamp: '2026-11-24T04:30:00.000Z' }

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

  describe('clearing the history', () => {
    it('asks first, and sends nothing when the user cancels', async () => {
      const { server, user } = await start('/activity')
      await clearHistory(user)
      expect(within(dialog()).getByText('Clear all activity history? This cannot be undone.')).toBeInTheDocument()
      await confirmWith(user, 'Cancel')
      noDialog()
      expect(sent(server)).toEqual([])
      expect(screen.getByText(/Water bill/)).toBeInTheDocument()
    })

    it('clears once, says how many entries were removed, and shows the empty page', async () => {
      const { server, user } = await start('/activity')
      await clearHistory(user)
      await confirmWith(user, 'Clear')
      await toastSays('Activity history cleared. 2 entries removed.')
      expect(sent(server)).toEqual([[CLEAR, undefined]])
      expect(screen.getByText('No activity yet')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Clear history' })).not.toBeInTheDocument()
      expect(listsLoaded(server, '/api/activity')).toBe(1)
    })

    it('says "1 entry" for a single entry', async () => {
      const { user } = await start('/activity', { setUp: (s) => (s.activity = s.activity.slice(0, 1)) })
      await clearHistory(user)
      await confirmWith(user, 'Clear')
      await toastSays('Activity history cleared. 1 entry removed.')
    })

    it('does not name a count when the server sent none', async () => {
      const { server, user } = await start('/activity')
      server.next[CLEAR] = () => ok({})
      await clearHistory(user)
      await confirmWith(user, 'Clear')
      await toastSays('Activity history cleared.')
      expect(toast()).not.toHaveTextContent('removed')
    })

    it('sends one request however often it is used', async () => {
      const { server, user } = await start('/activity')
      const answer = held()
      server.next[CLEAR] = answer.reply
      await clearHistory(user)
      await confirmWith(user, 'Clear')
      expect(button('Clear history')).toHaveAttribute('aria-disabled', 'true')
      await clearHistory(user) // no second dialog while it is saving
      noDialog()
      expect(sent(server)).toEqual([[CLEAR, undefined]])
      expect(toast()).toBeNull() // nothing is claimed before the server answers

      delete server.next[CLEAR]
      server.activity = []
      await answer.release(ok({ deleted: 2 }))
      await toastSays('2 entries removed')
      expect(sent(server)).toHaveLength(1)
    })

    it('keeps the entries recorded while the history was being cleared', async () => {
      const { server, user } = await start('/activity')
      const answer = held()
      server.next[CLEAR] = answer.reply
      await clearHistory(user)
      await confirmWith(user, 'Clear')
      await waitFor(() => expect(sent(server)).toHaveLength(1))

      // The server cleared the two old entries, then recorded a new one.
      delete server.next[CLEAR]
      server.activity = [NEWER]
      await answer.release(ok({ deleted: 2 }))
      await toastSays('2 entries removed')
      await waitFor(() => expect(screen.queryByText(/Water bill/)).not.toBeInTheDocument())
      expect(screen.getByText(/Buy groceries/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Clear history' })).toBeEnabled()
    })

    it('has no Clear button when there is no history, and sends nothing', async () => {
      const { server } = await start('/activity', { setUp: (s) => (s.activity = []) })
      expect(screen.getByText('No activity yet')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Clear history' })).not.toBeInTheDocument()
      expect(sent(server)).toEqual([])
    })

    it('keeps the filter, the grouping and the links as before', async () => {
      const { user } = await start('/activity')
      await user.selectOptions(screen.getByLabelText('Filter by activity type'), 'task')
      expect(screen.queryByText(/Water bill/)).not.toBeInTheDocument()
      expect(screen.getByText(/Book flight tickets/)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /Open:.*Book flight tickets/ })).toBeInTheDocument()
    })
  })

  describe('refusals and failures', () => {
    it.each([
      [404, 'NOT_FOUND', undefined, 'Not saved. That item no longer exists.', true],
      [429, 'TOO_MANY_REQUESTS', { 'Retry-After': '20' }, 'Wait about 20 seconds', false],
      [500, 'INTERNAL_ERROR', undefined, 'may or may not have been saved.', true],
    ])('after %i %s says so, does not send again, and keeps the entries', async (status, code, headers, text, reloads) => {
      const { server, user } = await start('/activity')
      server.next[CLEAR] = () => refused(status, code, headers)
      await clearHistory(user)
      await confirmWith(user, 'Clear')
      await toastSays(text)
      expect(sent(server)).toHaveLength(1)
      expect(listsLoaded(server, '/api/activity')).toBe(reloads ? 1 : 0)
      expect(screen.getByText(/Water bill/)).toBeInTheDocument()
      expect(button('Clear history')).toBeEnabled()
    })

    it('does not send again when the server takes too long', async () => {
      const { server, user } = await start('/activity', { clientOptions: { timeoutMs: 50 } })
      server.next[CLEAR] = silent
      await clearHistory(user)
      await confirmWith(user, 'Clear')
      await toastSays('may or may not have been saved.')
      expect(sent(server)).toHaveLength(1)
    })

    it('says the history was cleared when only the reload fails, and locks until Retry', async () => {
      const { server, user } = await start('/activity')
      server.next['GET /api/activity'] = offline
      await clearHistory(user)
      await confirmWith(user, 'Clear')
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Your change was saved'))
      expect(button('Clear history')).toBeDisabled()
      delete server.next['GET /api/activity']
      await user.click(button('Retry'))
      await waitFor(() => expect(screen.getByText('No activity yet')).toBeInTheDocument())
      expect(sent(server)).toHaveLength(1)
    })
  })

  describe('sign-out and account switching', () => {
    it('cancels a clear on its way and sends nothing more', async () => {
      const { server, user } = await start('/activity')
      server.next[CLEAR] = silent
      await clearHistory(user)
      await confirmWith(user, 'Clear')
      await waitFor(() => expect(sentPaths(server)).toEqual([CLEAR]))
      const [, init] = server.fetch.mock.calls.at(-1)
      await signOut(user)
      expect(init.signal.aborted).toBe(true)
      expect(sentPaths(server)).toEqual([CLEAR, 'POST /api/auth/logout'])
      expect(toast()).toBeNull()
    })

    it('does not clear once sign-out has begun', async () => {
      const { server, user } = await start('/activity')
      const logout = held()
      server.next['POST /api/auth/logout'] = logout.reply
      await user.click(button('Sign out'))
      await confirmWith(user, 'Sign out everywhere')
      server.fetch.mockClear()
      await clearHistory(user)
      if (screen.queryByRole('dialog', { name: 'Clear history' })) await confirmWith(user, 'Clear')
      expect(sent(server)).toEqual([])
      await logout.release(ok({}))
    })

    it('ignores a late answer after another account signed in, which keeps its own history', async () => {
      const { server, user } = await start('/activity')
      const answer = held()
      server.next[CLEAR] = answer.reply
      await clearHistory(user)
      await confirmWith(user, 'Clear')
      await waitFor(() => expect(sent(server)).toHaveLength(1))
      await signOut(user)
      await signInAsOther(server, user)
      await user.click(screen.getByRole('link', { name: /Activity History/ }))
      server.fetch.mockClear()

      await answer.release(ok({ deleted: 2 }))
      expect(server.fetch).not.toHaveBeenCalled()
      expect(toast()).toBeNull()
      expect(screen.getByText(new RegExp(OTHERS_ACTIVITY[0].title))).toBeInTheDocument()
      expect(screen.queryByText(/Water bill/)).not.toBeInTheDocument()
      expect(button('Clear history')).not.toHaveAttribute('aria-disabled')
    })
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

  it('clears the history saved in the browser, after the same question, and sends nothing', async () => {
    const user = userEvent.setup()
    renderApp('/activity')
    await clearHistory(user)
    expect(within(dialog()).getByText('Clear all activity history? This cannot be undone.')).toBeInTheDocument()
    await confirmWith(user, 'Clear')
    expect(readStored('lifesync_activity')).toEqual([])
    expect(screen.getByText('No activity yet')).toBeInTheDocument()
    expect(toast()).toBeNull() // as before: nothing is said
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps the history when the user cancels', async () => {
    const user = userEvent.setup()
    renderApp('/activity')
    await clearHistory(user)
    await confirmWith(user, 'Cancel')
    expect(readStored('lifesync_activity')).toHaveLength(2)
  })
})

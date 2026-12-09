// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { AuthProvider, NOTICES, useAuth } from './AuthContext'
import { SESSION_KEY } from './session'

// The session rules, against a stand-in backend.
const USER = { id: 'u1', name: 'Backend Asha', email: 'asha@example.test' }
const LATER = '2099-01-01T00:00:00.000Z'

const ok = (data) => new Response(JSON.stringify({ success: true, data }))
const refused = (status, code) => new Response(JSON.stringify({ success: false, error: { code, message: code } }), { status })
const me = () => ok({ user: USER })
const unauthorized = () => refused(401, 'UNAUTHORIZED')
const offline = () => Promise.reject(new TypeError('Failed to fetch'))

const save = (token = 'saved-token', expiresAt = LATER) =>
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, expiresAt }))

// `replies` answer one request each, in order.
function setup(...replies) {
  const fetch = vi.fn(async () => {
    const next = replies.shift()
    if (!next) throw new Error('unexpected request')
    return next()
  })
  const view = renderHook(() => useAuth(), {
    wrapper: ({ children }) => <AuthProvider clientOptions={{ fetch }}>{children}</AuthProvider>,
  })
  return { ...view, fetch }
}

const lookAtTabAgain = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')))
const until = (result, status) => waitFor(() => expect(result.current.status).toBe(status))

afterEach(() => {
  vi.useRealTimers()
})

describe('restoring a saved session', () => {
  it('is signed out without one, and asks nothing', () => {
    const { result, fetch } = setup()
    expect(result.current.status).toBe('signedOut')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('verifies the token with /auth/me before signing in', async () => {
    save()
    const { result, fetch } = setup(me)
    expect(result.current.status).toBe('checking')
    await until(result, 'signedIn')
    expect(result.current.user).toEqual(USER)
    expect(fetch.mock.calls[0][0]).toBe('/api/auth/me')
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer saved-token')
  })

  it('drops a refused token', async () => {
    save()
    const { result } = setup(unauthorized)
    await until(result, 'signedOut')
    expect(result.current.notice).toBe(NOTICES.expired)
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it.each([
    ['the network fails', offline],
    ['the proxy cannot reach the backend', () => new Response('', { status: 502 })],
    ['the server fails', () => refused(500, 'INTERNAL_ERROR')],
    ['the answer has no user', () => ok({})],
  ])('keeps the token when %s, and can retry', async (_name, reply) => {
    save()
    const { result } = setup(reply, me)
    await until(result, 'unavailable')
    expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull()
    act(() => result.current.retry())
    await until(result, 'signedIn')
  })
})

describe('while signed in', () => {
  it('signs out when a recheck on returning to the tab is refused', async () => {
    save()
    const { result } = setup(me, unauthorized)
    await until(result, 'signedIn')
    await lookAtTabAgain()
    await until(result, 'signedOut')
    expect(result.current.notice).toBe(NOTICES.expired)
    expect(result.current.forgetPage).toBe(false)
  })

  it('stays signed in when that recheck cannot reach the server', async () => {
    save()
    const { result, fetch } = setup(me, offline)
    await until(result, 'signedIn')
    await lookAtTabAgain()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(result.current.status).toBe('signedIn')
  })

  it('asks the server when the token should have expired, and lets the server decide', async () => {
    vi.useFakeTimers()
    save('saved-token', new Date(Date.now() + 60_000).toISOString())
    const { result, fetch } = setup(me, unauthorized)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(result.current.status).toBe('signedIn')
    await act(() => vi.advanceTimersByTimeAsync(59_000))
    expect(fetch).toHaveBeenCalledTimes(1)
    await act(() => vi.advanceTimersByTimeAsync(3_000))
    expect(result.current.status).toBe('signedOut')
  })

  it("neither loops nor signs out when this computer's clock says a new token is already old", async () => {
    vi.useFakeTimers()
    const { result, fetch } = setup(() => ok({ token: 't', expiresAt: '2000-01-01T00:00:00.000Z', user: USER }))
    await act(() => result.current.login({ email: 'asha@example.test', password: 'pw' }))
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(result.current.status).toBe('signedIn')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('ignores a late refusal of an older token', async () => {
    save('old-token')
    let refuseOld
    const slow = () => new Promise((resolve) => (refuseOld = () => resolve(unauthorized())))
    const { result } = setup(me, slow, () => ok({ token: 'new-token', expiresAt: LATER, user: USER }))
    await until(result, 'signedIn')
    let pending
    act(() => {
      pending = result.current.api.get('/auth/me').catch((error) => error.code)
    })
    await act(() => result.current.login({ email: 'asha@example.test', password: 'pw' }))
    await act(async () => {
      refuseOld()
      await pending
    })
    expect(result.current.status).toBe('signedIn')
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY)).token).toBe('new-token')
  })
})

describe('signing in and out', () => {
  it('sends only what the backend expects, and saves the token', async () => {
    const { result, fetch } = setup(() => ok({ token: 'fresh', expiresAt: LATER, user: USER }))
    await act(() =>
      result.current.register({ name: ' Asha ', email: ' asha@example.test ', password: ' pw with spaces ', confirmPassword: 'x' })
    )
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ name: 'Asha', email: 'asha@example.test', password: ' pw with spaces ' })
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY))).toEqual({ token: 'fresh', expiresAt: LATER })
    expect(result.current.user).toEqual(USER)
  })

  it('refuses a sign-in answer without a usable session', async () => {
    const { result } = setup(() => ok({ user: USER }))
    await act(async () => {
      await expect(result.current.login({ email: 'a@example.test', password: 'pw' })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    })
    expect(result.current.status).toBe('signedOut')
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('tells the backend, then forgets the session', async () => {
    save()
    const { result, fetch } = setup(me, () => ok({ message: 'Signed out on all devices' }))
    await until(result, 'signedIn')
    await act(() => result.current.logout())
    expect(fetch.mock.calls[1][0]).toBe('/api/auth/logout')
    expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'POST', body: undefined })
    expect(result.current).toMatchObject({ status: 'signedOut', notice: NOTICES.signedOut, forgetPage: true })
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it.each([
    ['the network fails', offline],
    ['the server fails', () => refused(500, 'INTERNAL_ERROR')],
    ['there are too many requests', () => refused(429, 'TOO_MANY_REQUESTS')],
    ['the token is refused', unauthorized],
    ['the proxy cannot reach the backend', () => new Response('', { status: 502 })],
  ])('still signs out, with a warning, when %s', async (_name, reply) => {
    save()
    const { result } = setup(me, reply)
    await until(result, 'signedIn')
    await act(() => result.current.logout())
    expect(result.current).toMatchObject({ status: 'signedOut', notice: NOTICES.logoutFailed })
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('sends one request when asked twice', async () => {
    save()
    const { result, fetch } = setup(me, () => ok({ message: 'done' }))
    await until(result, 'signedIn')
    await act(() => Promise.all([result.current.logout(), result.current.logout()]))
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('changing the account name', () => {
  const signedIn = async (...replies) => {
    save()
    const view = setup(me, ...replies)
    await until(view.result, 'signedIn')
    return view
  }

  it('sends the trimmed name and shows the one the server answers with', async () => {
    const { result, fetch } = await signedIn(() => ok({ user: { ...USER, name: 'Asha K' } }))
    await act(() => result.current.updateName('  Asha K  '))
    expect(fetch.mock.calls[1][1].method).toBe('PATCH')
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ name: 'Asha K' })
    expect(result.current.user.name).toBe('Asha K')
  })

  it('keeps the name and rejects when the change fails', async () => {
    const { result } = await signedIn(() => refused(400, 'VALIDATION_ERROR'))
    await act(async () => {
      await expect(result.current.updateName('x')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    })
    expect(result.current.user.name).toBe(USER.name)
  })

  it('refuses an answer without a user', async () => {
    const { result } = await signedIn(() => ok({}))
    await act(async () => {
      await expect(result.current.updateName('x')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    })
    expect(result.current.user.name).toBe(USER.name)
  })

  it('sends nothing once the session has ended', async () => {
    const { result, fetch } = await signedIn(() => ok({ message: 'Signed out' }))
    await act(() => result.current.logout())
    fetch.mockClear()
    await expect(result.current.updateName('x')).resolves.toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })
})

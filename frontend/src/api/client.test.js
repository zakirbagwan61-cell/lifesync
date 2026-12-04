import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createApiClient } from './client'

// The client against a stand-in fetch: no server and no network.
const answer = (body, { status = 200, headers } = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers })

const ok = (data, options) => answer({ success: true, data }, options)
const refused = (error, options) => answer({ success: false, error }, options)

const setup = (response, options) => {
  const fetch = vi.fn(async () => response)
  return { fetch, api: createApiClient({ fetch, ...options }) }
}

// A fetch that never answers, and gives up only when its signal is aborted (as the real one does).
const silentFetch = (_url, { signal }) =>
  new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
  })

const failureOf = (promise) =>
  promise.then(
    () => {
      throw new Error('the request should have failed')
    },
    (error) => error
  )

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('requests', () => {
  it('gets from the relative /api address and returns the data', async () => {
    const { api, fetch } = setup(ok({ bills: [] }))
    await expect(api.get('/bills')).resolves.toEqual({ bills: [] })
    expect(fetch).toHaveBeenCalledWith('/api/bills', expect.objectContaining({ method: 'GET', body: undefined, credentials: 'omit' }))
    expect(fetch.mock.calls[0][1].headers).toEqual({ Accept: 'application/json' })
  })

  it('encodes query values and leaves empty ones out', async () => {
    const { api, fetch } = setup(ok({}))
    await api.get('/search', { query: { q: 'rent & water', type: '', sort: undefined, limit: 5, offset: 0, kind: null } })
    expect(fetch.mock.calls[0][0]).toBe('/api/search?q=rent+%26+water&limit=5&offset=0')
  })

  it.each(['post', 'put', 'patch', 'delete'])('sends a JSON body with %s', async (name) => {
    const { api, fetch } = setup(ok({}, { status: name === 'post' ? 201 : 200 }))
    await api[name]('/bills', { body: { title: 'Rent' } })
    const [, init] = fetch.mock.calls[0]
    expect(init.method).toBe(name.toUpperCase())
    expect(init.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(init.body)).toEqual({ title: 'Rent' })
  })

  it('adds the token from getToken, and no header without one', async () => {
    let token = 'test-token'
    const fetch = vi.fn(async () => ok({}))
    const api = createApiClient({ fetch, getToken: () => token })
    await api.get('/auth/me')
    token = null
    await api.get('/auth/me')
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer test-token')
    expect(fetch.mock.calls[1][1].headers).not.toHaveProperty('Authorization')
  })

  it('accepts another base address', async () => {
    const { api, fetch } = setup(ok({}), { baseUrl: '/lifesync/api/' })
    await api.get('/health')
    expect(fetch.mock.calls[0][0]).toBe('/lifesync/api/health')
  })

  it('uses the global fetch when none is given', async () => {
    const fetch = vi.fn(async () => ok({ status: 'ok' }))
    vi.stubGlobal('fetch', fetch)
    await expect(createApiClient().get('/health')).resolves.toEqual({ status: 'ok' })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it.each(['bills', '//example.com/x', 'https://example.com', '/\\example.com', '/../admin', '/bills/%2E%2e/x', '/bills?status=paid', '/bills#x', undefined])(
    'refuses the path %s without sending anything',
    async (path) => {
      const { api, fetch } = setup(ok({}))
      await expect(api.get(path)).rejects.toThrow(TypeError)
      expect(fetch).not.toHaveBeenCalled()
    }
  )
})

describe('error answers', () => {
  it("keeps the backend's status, code, message, field messages and request ID", async () => {
    const { api } = setup(
      refused(
        { code: 'VALIDATION_ERROR', message: 'Check the fields', fields: { amount: 'Must be greater than 0' } },
        { status: 400, headers: { 'X-Request-Id': 'req-1' } }
      )
    )
    const error = await failureOf(api.post('/bills', { body: {} }))
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Check the fields',
      fields: { amount: 'Must be greater than 0' },
      requestId: 'req-1',
      retryAfter: null,
    })
  })

  it('says how long to wait after too many requests', async () => {
    const { api } = setup(refused({ code: 'TOO_MANY_REQUESTS', message: 'Slow down' }, { status: 429, headers: { 'Retry-After': '60' } }))
    await expect(api.get('/bills')).rejects.toMatchObject({ status: 429, code: 'TOO_MANY_REQUESTS', retryAfter: 60 })
  })

  it.each([
    ['an empty body (the proxy cannot reach the backend)', ''],
    ['an HTML page', '<h1>Bad gateway</h1>'],
    ['JSON of another shape', '{"oops":true}'],
  ])('reports a failed status with %s as HTTP_ERROR', async (_name, body) => {
    const { api } = setup(answer(body, { status: 502 }))
    await expect(api.get('/health')).rejects.toMatchObject({ status: 502, code: 'HTTP_ERROR' })
  })

  it.each([
    ['text that is not JSON', '<!doctype html>'],
    ['an empty body', ''],
    ['JSON without the success flag', '{"data":{}}'],
    ['success without data', '{"success":true}'],
    ['success false', '{"success":false,"error":{"code":"X"}}'],
    ['null', 'null'],
  ])('reports a 200 answer with %s as INVALID_RESPONSE', async (_name, body) => {
    const { api } = setup(answer(body))
    await expect(api.get('/health')).rejects.toMatchObject({ status: 200, code: 'INVALID_RESPONSE' })
  })
})

describe('no answer', () => {
  it('reports a network failure and keeps the cause', async () => {
    const cause = new TypeError('Failed to fetch')
    const api = createApiClient({ fetch: async () => Promise.reject(cause) })
    const error = await failureOf(api.get('/health'))
    expect(error).toMatchObject({ name: 'ApiError', status: 0, code: 'NETWORK_ERROR' })
    expect(error.cause).toBe(cause)
  })

  it('reports a connection lost while the body is read', async () => {
    const response = { ok: true, status: 200, headers: new Headers(), text: async () => Promise.reject(new TypeError('terminated')) }
    const { api } = setup(response)
    await expect(api.get('/health')).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
  })

  it('gives up after the time limit', async () => {
    vi.useFakeTimers()
    const api = createApiClient({ fetch: silentFetch, timeoutMs: 1000 })
    const failure = failureOf(api.get('/health'))
    await vi.advanceTimersByTimeAsync(1000)
    await expect(failure).resolves.toMatchObject({ status: 0, code: 'TIMEOUT' })
  })

  it('leaves no timer behind after an answer', async () => {
    vi.useFakeTimers()
    const { api } = setup(ok({}))
    await api.get('/health')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('passes a cancellation by the caller through as an AbortError', async () => {
    const api = createApiClient({ fetch: silentFetch })
    const controller = new AbortController()
    const failure = failureOf(api.get('/health', { signal: controller.signal }))
    controller.abort()
    const error = await failure
    expect(error.name).toBe('AbortError')
    expect(error).not.toBeInstanceOf(ApiError)
  })

  it('sends nothing when the signal is already cancelled', async () => {
    const { api, fetch } = setup(ok({}))
    await expect(api.get('/health', { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('a refused token', () => {
  const run = async (response, token) => {
    const onUnauthorized = vi.fn()
    const { api } = setup(response, { getToken: () => token, onUnauthorized })
    await failureOf(api.get('/auth/me'))
    return onUnauthorized
  }

  it('is reported with the token that was sent', async () => {
    const heard = await run(refused({ code: 'UNAUTHORIZED' }, { status: 401 }), 'old-token')
    expect(heard).toHaveBeenCalledExactlyOnceWith('old-token')
  })

  it.each([
    ['a wrong password', refused({ code: 'INVALID_CREDENTIALS' }, { status: 401 }), 't'],
    ['another failure', refused({ code: 'INTERNAL_ERROR' }, { status: 500 }), 't'],
    ['a request without a token', refused({ code: 'UNAUTHORIZED' }, { status: 401 }), null],
  ])('is not reported for %s', async (_name, response, token) => {
    expect(await run(response, token)).not.toHaveBeenCalled()
  })
})

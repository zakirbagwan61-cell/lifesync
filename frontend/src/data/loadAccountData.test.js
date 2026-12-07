// @vitest-environment jsdom
// jsdom, so that the tests can show that browser storage is never touched.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createApiClient } from '../api/client'
import { apiAnswers, dataFetch, emptyAnswers, ok, refused, silent } from '../test/apiFixtures'
import { activity, appointments, bills, documents, seedStorage, subscriptions, tasks } from '../test/fixtures'
import { loadAccountData } from './loadAccountData'

const PATHS = [
  '/api/bills',
  '/api/documents',
  '/api/subscriptions',
  '/api/tasks',
  '/api/appointments',
  '/api/activity',
  '/api/reminders/snoozes',
]

// The real client over a stand-in fetch, so token and error handling are the ones the app uses.
function setup(options, clientOptions) {
  const fetch = vi.fn(dataFetch(options))
  return { fetch, api: createApiClient({ fetch, ...clientOptions }) }
}

const failureOf = (promise) =>
  promise.then(
    () => {
      throw new Error('the load should have failed')
    },
    (error) => error
  )

const signalsSent = (fetch) => fetch.mock.calls.map(([, init]) => init.signal)

// The usual answers, with fields of the first record in one list replaced.
const changed = (path, name, changes) => {
  const answers = apiAnswers()
  Object.assign(answers[path][name][0], changes)
  return answers
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('requests', () => {
  it('gets each of the seven lists once, and sends nothing else', async () => {
    const { api, fetch } = setup()
    await loadAccountData(api)
    expect(fetch.mock.calls.map(([url]) => url).sort()).toEqual([...PATHS].sort())
    for (const [, init] of fetch.mock.calls) {
      expect(init).toMatchObject({ method: 'GET', body: undefined })
    }
  })

  it('sends the signed-in token with every request', async () => {
    const { api, fetch } = setup(undefined, { getToken: () => 'test-token' })
    await loadAccountData(api)
    expect(fetch.mock.calls.map(([, init]) => init.headers.Authorization)).toEqual(PATHS.map(() => 'Bearer test-token'))
  })

  it('asks for all of them without waiting for one another', () => {
    const fetch = vi.fn((_url, init) => silent(init))
    const controller = new AbortController()
    const load = failureOf(loadAccountData(createApiClient({ fetch }), { signal: controller.signal }))
    expect(fetch).toHaveBeenCalledTimes(7)
    controller.abort()
    return load
  })
})

describe('mapping', () => {
  it('returns the records in the shapes the pages use, without the server extras', async () => {
    const { api } = setup()
    await expect(loadAccountData(api)).resolves.toStrictEqual({
      bills,
      documents,
      subscriptions,
      tasks,
      appointments,
      activity,
      snoozes: { 'bill-b-rent': '2026-11-27', 'task-t-fees': '2026-12-01' },
    })
  })

  it('returns empty lists and no snoozes for a new account', async () => {
    const { api } = setup({ answers: emptyAnswers() })
    await expect(loadAccountData(api)).resolves.toStrictEqual({
      bills: [],
      documents: [],
      subscriptions: [],
      tasks: [],
      appointments: [],
      activity: [],
      snoozes: {},
    })
  })

  it.each([undefined, null])('leaves out an activity item id that is %s', async (itemId) => {
    const { api } = setup({ answers: changed('/api/activity', 'activity', { itemId }) })
    const [entry] = (await loadAccountData(api)).activity
    expect(entry).not.toHaveProperty('itemId')
    expect(entry.title).toBe('Water bill')
  })

  it('keeps a reminder id that is also a special object name as an ordinary snooze', async () => {
    const answers = apiAnswers({
      '/api/reminders/snoozes': { snoozes: [{ reminderId: '__proto__', snoozedUntil: '2026-11-27' }] },
    })
    const { snoozes } = await loadAccountData(setup({ answers }).api)
    expect(Object.keys(snoozes)).toEqual(['__proto__'])
    expect(Object.getPrototypeOf(snoozes)).toBe(Object.prototype)
  })
})

describe('answers that cannot be read', () => {
  it.each(PATHS)('fails when the list is missing from %s', async (path) => {
    const { api } = setup({ answers: apiAnswers({ [path]: {} }) })
    const error = await failureOf(loadAccountData(api))
    expect(error).toBeInstanceOf(ApiError)
    expect(error.code).toBe('INVALID_RESPONSE')
  })

  it.each([
    ['no data', null],
    ['a list that is an object', { bills: {} }],
    ['a record that is not an object', { bills: ['Rent'] }],
    ['an empty record', { bills: [null] }],
  ])('fails for %s', async (_name, data) => {
    const { api } = setup({ answers: apiAnswers({ '/api/bills': data }) })
    await expect(loadAccountData(api)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
  })

  it.each([
    ['/api/bills', 'bills', { id: '' }],
    ['/api/bills', 'bills', { amount: '15000' }],
    ['/api/bills', 'bills', { status: 'overdue' }],
    ['/api/bills', 'bills', { paidAt: undefined }],
    ['/api/documents', 'documents', { expiryDate: null }],
    ['/api/documents', 'documents', { number: 12345 }],
    ['/api/subscriptions', 'subscriptions', { cycle: 'Weekly' }],
    ['/api/subscriptions', 'subscriptions', { autoRenew: 'yes' }],
    ['/api/tasks', 'tasks', { priority: 'Urgent' }],
    ['/api/tasks', 'tasks', { deadline: '28/11/2026' }],
    ['/api/appointments', 'appointments', { time: '3 pm' }],
    ['/api/appointments', 'appointments', { completed: 0 }],
    ['/api/activity', 'activity', { type: 'note' }],
    ['/api/activity', 'activity', { timestamp: 'yesterday' }],
    ['/api/activity', 'activity', { itemId: 7 }],
    ['/api/reminders/snoozes', 'snoozes', { reminderId: '' }],
    ['/api/reminders/snoozes', 'snoozes', { snoozedUntil: undefined }],
  ])('fails for a wrong field in %s: %s %o', async (path, name, changes) => {
    const { api } = setup({ answers: changed(path, name, changes) })
    await expect(loadAccountData(api)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
  })

  it('names the list but repeats no value from it', async () => {
    const { api } = setup({ answers: changed('/api/documents', 'documents', { number: 987654321 }) })
    const error = await failureOf(loadAccountData(api))
    expect(error.message).toContain('documents')
    expect(error.message).not.toMatch(/987654321|Asha/)
  })

  it('passes on a body that is not the usual one', async () => {
    const { api } = setup({ replies: { '/api/tasks': () => new Response('<html>', { status: 200 }) } })
    await expect(loadAccountData(api)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 })
  })
})

describe('failed requests', () => {
  it.each(PATHS)('gives no data at all when only %s fails', async (path) => {
    const { api } = setup({ replies: { [path]: () => refused(500, 'INTERNAL_ERROR') } })
    await expect(loadAccountData(api)).rejects.toMatchObject({ code: 'INTERNAL_ERROR', status: 500 })
  })

  it('keeps the details the server sent', async () => {
    const headers = { 'Retry-After': '30', 'X-Request-Id': 'req-1' }
    const { api } = setup({ replies: { '/api/bills': () => refused(429, 'TOO_MANY_REQUESTS', headers) } })
    await expect(loadAccountData(api)).rejects.toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      retryAfter: 30,
      requestId: 'req-1',
    })
  })

  it('reports a server that cannot be reached', async () => {
    const fetch = async () => {
      throw new TypeError('Failed to fetch')
    }
    await expect(loadAccountData(createApiClient({ fetch }))).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
  })

  it('reports a request that takes too long', async () => {
    vi.useFakeTimers()
    const { api } = setup({ replies: { '/api/activity': silent } }, { timeoutMs: 1000 })
    const failed = failureOf(loadAccountData(api))
    await vi.advanceTimersByTimeAsync(1000)
    expect(await failed).toMatchObject({ code: 'TIMEOUT' })
  })

  it.each([
    ['a refused request', () => refused(500, 'INTERNAL_ERROR')],
    ['an unreadable list', () => ok({})],
  ])('cancels the requests still waiting after %s', async (_name, reply) => {
    const replies = Object.fromEntries(PATHS.map((path) => [path, silent]))
    const { api, fetch } = setup({ replies: { ...replies, '/api/bills': reply } })
    await failureOf(loadAccountData(api))
    expect(signalsSent(fetch).slice(1).every((signal) => signal.aborted)).toBe(true)
  })

  it('tells the sign-in handling about a refused token', async () => {
    const onUnauthorized = vi.fn()
    const { api } = setup(
      { replies: { '/api/bills': () => refused(401, 'UNAUTHORIZED') } },
      { getToken: () => 'old-token', onUnauthorized }
    )
    await expect(loadAccountData(api)).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 })
    expect(onUnauthorized).toHaveBeenCalledWith('old-token')
  })
})

describe('cancellation', () => {
  const allSilent = Object.fromEntries(PATHS.map((path) => [path, silent]))

  it('sends nothing when already cancelled', async () => {
    const { api, fetch } = setup()
    await expect(loadAccountData(api, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('cancels all seven requests and rejects with the reason given', async () => {
    const { api, fetch } = setup({ replies: allSilent })
    const controller = new AbortController()
    const failed = failureOf(loadAccountData(api, { signal: controller.signal }))
    const reason = new Error('signed out')
    controller.abort(reason)
    expect(await failed).toBe(reason)
    expect(signalsSent(fetch).map((signal) => signal.aborted)).toEqual(PATHS.map(() => true))
  })

  it('gives no data when cancelled after the answers have arrived', async () => {
    const controller = new AbortController()
    const answers = apiAnswers()
    // Answers at once without looking at the signal, then the caller cancels.
    const api = { get: async (path) => answers[`/api${path}`] }
    const failed = failureOf(loadAccountData(api, { signal: controller.signal }))
    controller.abort()
    expect(await failed).toMatchObject({ name: 'AbortError' })
  })

  it('stops listening to the signal once it is done', async () => {
    const controller = new AbortController()
    const add = vi.spyOn(controller.signal, 'addEventListener')
    const remove = vi.spyOn(controller.signal, 'removeEventListener')
    await loadAccountData(setup().api, { signal: controller.signal })
    expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0][1])
  })
})

describe('browser storage', () => {
  it('is not read, written or cleared, whether the load works or fails', async () => {
    seedStorage()
    const before = JSON.stringify(localStorage)
    const used = ['getItem', 'setItem', 'removeItem', 'clear', 'key'].map((method) => vi.spyOn(Storage.prototype, method))

    await loadAccountData(setup().api)
    await failureOf(loadAccountData(setup({ replies: { '/api/bills': () => refused(500, 'INTERNAL_ERROR') } }).api))

    for (const spy of used) expect(spy).not.toHaveBeenCalled()
    vi.restoreAllMocks()
    expect(JSON.stringify(localStorage)).toBe(before)
  })
})

import { describe, expect, it } from 'vitest'
import { SESSION_KEY, createSessionStore, isSession } from './session'

const SESSION = { token: 'abc.def.ghi', expiresAt: '2099-01-01T00:00:00.000Z' }

const fakeStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  }
}

describe('session store', () => {
  it('starts empty', () => {
    expect(createSessionStore(fakeStorage()).read()).toBeNull()
  })

  it('saves only the token and its expiry, and a reload finds them', () => {
    const storage = fakeStorage()
    createSessionStore(storage).write({ ...SESSION, user: { email: 'a@example.test' } })
    expect([...storage.data.keys()]).toEqual([SESSION_KEY])
    expect(JSON.parse(storage.data.get(SESSION_KEY))).toEqual(SESSION)
    expect(createSessionStore(storage).read()).toEqual(SESSION)
  })

  it('clears the saved session', () => {
    const storage = fakeStorage()
    const store = createSessionStore(storage)
    store.write(SESSION)
    store.clear()
    expect(store.read()).toBeNull()
    expect(storage.data.size).toBe(0)
  })

  it.each([
    '{not json',
    'null',
    '{"token":1}',
    JSON.stringify({ token: 'a b', expiresAt: SESSION.expiresAt }),
    JSON.stringify({ token: 'x', expiresAt: 'soon' }),
  ])('drops the unusable saved value %s', (text) => {
    const storage = fakeStorage({ [SESSION_KEY]: text })
    expect(createSessionStore(storage).read()).toBeNull()
    expect(storage.data.size).toBe(0)
  })

  it('keeps the session in memory when storage refuses to save, leaving no older token behind', () => {
    const storage = fakeStorage({ [SESSION_KEY]: JSON.stringify(SESSION) })
    storage.setItem = () => {
      throw new Error('full')
    }
    const store = createSessionStore(storage)
    store.write({ ...SESSION, token: 'newer' })
    expect(store.read().token).toBe('newer')
    expect(storage.data.size).toBe(0)
  })

  it('works without any storage', () => {
    const store = createSessionStore(null)
    store.write(SESSION)
    expect(store.read()).toEqual(SESSION)
    store.clear()
    expect(store.read()).toBeNull()
  })

  it('does not accept a missing session', () => {
    expect(isSession(undefined)).toBe(false)
  })
})

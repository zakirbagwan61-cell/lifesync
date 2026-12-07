// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { AppProvider, useApp } from '../context/AppContext'
import { freezeToday } from '../test/render'
import { readStored, seedStorage, storageFixture } from '../test/fixtures'
import { DATA_SOURCES, createDataSource, resolveDataSource } from './dataSource'

// Everything saved, exactly as text, so any change at all would show.
const everythingSaved = () => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))

// Saved data, including values the app itself does not own.
const seedExistingData = () => {
  seedStorage(storageFixture())
  // the fixture has no name; without one the app saves its default, as it always has
  localStorage.setItem('lifesync_user', JSON.stringify('Asha'))
  localStorage.setItem('lifesync-theme', 'dark')
  localStorage.setItem('lifesync_bills_unreadable_backup', '{not json')
  localStorage.setItem('another_app', 'keep me')
}

const watchWrites = () => [
  vi.spyOn(Storage.prototype, 'setItem'),
  vi.spyOn(Storage.prototype, 'removeItem'),
  vi.spyOn(Storage.prototype, 'clear'),
]

beforeEach(() => {
  vi.stubEnv('VITE_DATA_SOURCE', undefined) // whatever the shell running the tests has set
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('choosing the data source', () => {
  it('is LocalStorage when nothing is configured', () => {
    const source = createDataSource()
    expect(source).toEqual({ mode: DATA_SOURCES.LOCAL, apiClient: null })
  })

  it.each([undefined, null, '', '  ', 'local', 'LOCAL'])('is LocalStorage for %j, without a warning', (value) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(resolveDataSource(value)).toBe('local')
    expect(warn).not.toHaveBeenCalled()
  })

  it.each(['mongo', 'apis', 'true'])('falls back to LocalStorage with a warning for %j', (value) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(resolveDataSource(value)).toBe('local')
    expect(warn).toHaveBeenCalledOnce()
  })

  it.each(['api', ' API '])('is the API for %j', (value) => {
    expect(resolveDataSource(value)).toBe('api')
  })

  it('follows VITE_DATA_SOURCE', () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'api')
    const source = createDataSource()
    expect(source.mode).toBe(DATA_SOURCES.API)
    expect(source.apiClient).toEqual(expect.objectContaining({ get: expect.any(Function), post: expect.any(Function) }))
  })

  it('passes settings on to the API client', async () => {
    const fetch = vi.fn(async () => new Response('{"success":true,"data":{"status":"ok"}}'))
    const { apiClient } = createDataSource({ mode: 'api', clientOptions: { fetch } })
    await expect(apiClient.get('/health')).resolves.toEqual({ status: 'ok' })
    expect(fetch.mock.calls[0][0]).toBe('/api/health')
  })
})

describe('saved LocalStorage data', () => {
  it('is not touched by switching sources, or by API requests that work or fail', async () => {
    seedExistingData()
    const before = everythingSaved()
    const writes = watchWrites()

    createDataSource({ mode: 'local' })
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"success":true,"data":{"bills":[]}}'))
      .mockResolvedValueOnce(new Response('{"success":false,"error":{"code":"UNAUTHORIZED"}}', { status: 401 }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { apiClient } = createDataSource({ mode: 'api', clientOptions: { fetch } })
    await apiClient.get('/bills')
    await expect(apiClient.get('/bills')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(apiClient.post('/data/reset', { body: {} })).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
    createDataSource({ mode: 'local' })

    for (const write of writes) expect(write).not.toHaveBeenCalled()
    expect(everythingSaved()).toEqual(before)
  })

  it.each([undefined, 'api'])('is what the app shows and keeps without sign-in, when VITE_DATA_SOURCE is %s', (value) => {
    vi.stubEnv('VITE_DATA_SOURCE', value)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    freezeToday()
    seedExistingData()
    const before = everythingSaved()

    const { result } = renderHook(() => useApp(), { wrapper: AppProvider })
    createDataSource()

    expect(result.current.bills).toEqual(storageFixture().lifesync_bills)
    expect(everythingSaved()).toEqual(before)

    // changes are still saved in LocalStorage, and nothing is sent anywhere
    act(() => result.current.markBillPaid('b-power'))
    expect(readStored('lifesync_bills').find((b) => b.id === 'b-power').status).toBe('paid')
    expect(fetch).not.toHaveBeenCalled()
  })
})

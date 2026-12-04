// Chooses where the app's data comes from.
//
//   local  the browser's LocalStorage (the default)
//   api    the LifeSync backend. So far only accounts use it (see auth/): no module is connected
//          yet, so after signing in the pages keep using LocalStorage.
//
// The choice is a build setting, VITE_DATA_SOURCE, given in the shell when Vite starts. It is not
// saved in the browser, and choosing a source never reads, copies, changes or clears saved data.
import { createApiClient } from '../api/client'

export const DATA_SOURCES = Object.freeze({ LOCAL: 'local', API: 'api' })

// Only a clear "api" selects the API. Anything missing or unknown means LocalStorage.
export function resolveDataSource(value) {
  const mode = String(value ?? '').trim().toLowerCase()
  if (mode === DATA_SOURCES.API) return DATA_SOURCES.API
  if (mode && mode !== DATA_SOURCES.LOCAL) {
    console.warn('LifeSync: VITE_DATA_SOURCE must be "local" or "api"; using "local".')
  }
  return DATA_SOURCES.LOCAL
}

// Returns { mode, apiClient }. The client exists only in API mode, so local mode cannot send requests.
export function createDataSource({ mode = import.meta.env.VITE_DATA_SOURCE, clientOptions } = {}) {
  const resolved = resolveDataSource(mode)
  return Object.freeze({
    mode: resolved,
    apiClient: resolved === DATA_SOURCES.API ? createApiClient(clientOptions) : null,
  })
}

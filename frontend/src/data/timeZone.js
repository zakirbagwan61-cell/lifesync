// The server dates a payment and a task's completion in the time zone saved on the account, so the
// browser's zone is saved first. Returns a `prepare(signal)` step for the write layer: if it fails,
// the change is not sent. A zone name the server does not know is left as it was: it must not make
// paying or completing impossible.
export const createTimeZoneStep = (api) => async (signal) => {
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
  if (!timeZone) return
  try {
    await api.request('/auth/me', { method: 'PATCH', body: { timeZone }, signal })
  } catch (error) {
    if (error.code !== 'VALIDATION_ERROR') throw error
  }
}

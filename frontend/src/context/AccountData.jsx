// API mode: loads the signed-in account's data and keeps it in memory. Nothing is shown until all of
// it has arrived. It is read-only, and nothing here reads or writes browser storage.
//
//   <AccountData>{(value) => ...}</AccountData>   `value` is what useApp() returns in this mode
//
// Data is loaded when this first appears and on Retry. After that it is refreshed when the tab
// becomes visible, if the last load or refresh finished at least REFRESH_AFTER_MS ago. A refresh that
// fails leaves the data on screen as it was.
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { DataUnavailable, LoadingData } from '../components/auth/SessionStatus'
import { loadAccountData } from '../data/loadAccountData'

const REFRESH_AFTER_MS = 60_000

const ignore = () => {}

// The same actions as the LocalStorage data layer, none of which does anything. The controls that
// would call them are disabled (hooks/useReadOnly.js).
const ACTIONS = Object.freeze(
  Object.fromEntries(
    [
      'setUserName',
      'addBill', 'updateBill', 'deleteBill', 'markBillPaid', 'reopenBill',
      'addDocument', 'updateDocument', 'deleteDocument',
      'addSubscription', 'updateSubscription', 'deleteSubscription', 'renewSubscription',
      'addTask', 'updateTask', 'deleteTask', 'toggleTask',
      'addAppointment', 'updateAppointment', 'deleteAppointment', 'toggleAppointment',
      'clearActivity', 'snoozeReminder', 'unsnoozeReminder',
      'resetAllData',
    ].map((name) => [name, ignore])
  )
)

export default function AccountData({ children }) {
  const { api } = useAuth()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState({ status: 'loading' })
  // When the last load or refresh finished, successful or not. The data on screen is never newer than
  // this, so one time covers both "the data is old enough" and "the last attempt was long enough ago".
  const finishedAt = useRef(0)

  // Depends on nothing else about the account: a session recheck must not load the data again.
  useEffect(() => {
    const controller = new AbortController()
    const settle = (next) => {
      if (controller.signal.aborted) return
      finishedAt.current = Date.now()
      setState(next)
    }
    loadAccountData(api, { signal: controller.signal }).then(
      (data) => settle({ status: 'ready', data }),
      (error) => settle({ status: 'failed', error })
    )
    return () => controller.abort()
  }, [api, attempt])

  // Only while data is on screen: after a failed first load there is Retry, which never waits.
  const ready = state.status === 'ready'
  useEffect(() => {
    if (!ready) return undefined
    const controller = new AbortController()
    let running = false

    const refresh = async () => {
      if (document.visibilityState !== 'visible' || running) return
      if (Date.now() - finishedAt.current < REFRESH_AFTER_MS) return
      running = true
      try {
        const data = await loadAccountData(api, { signal: controller.signal })
        if (!controller.signal.aborted) setState({ status: 'ready', data })
      } catch {
        // Keep what is on screen. A refused token has already ended the session (AuthContext).
      }
      finishedAt.current = Date.now()
      running = false
    }

    document.addEventListener('visibilitychange', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      controller.abort()
    }
  }, [api, ready])

  const retry = () => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }

  if (state.status === 'loading') return <LoadingData />
  if (state.status === 'failed') return <DataUnavailable error={state.error} onRetry={retry} />
  // The name is fixed: the one saved in this browser may belong to someone else.
  return children({ userName: 'Friend', ...state.data, ...ACTIONS })
}

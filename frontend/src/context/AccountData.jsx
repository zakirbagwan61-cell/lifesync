// API mode: loads the signed-in account's data and keeps it in memory. Nothing is shown until all of
// it has arrived. It is read-only, and nothing here reads or writes browser storage.
//
//   <AccountData>{(value) => ...}</AccountData>   `value` is what useApp() returns in this mode
//
// Data is loaded when this first appears and on Retry, and is not refreshed otherwise.
import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { DataUnavailable, LoadingData } from '../components/auth/SessionStatus'
import { loadAccountData } from '../data/loadAccountData'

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

  // Depends on nothing else about the account: a session recheck must not load the data again.
  useEffect(() => {
    const controller = new AbortController()
    const settle = (next) => {
      if (!controller.signal.aborted) setState(next)
    }
    loadAccountData(api, { signal: controller.signal }).then(
      (data) => settle({ status: 'ready', data }),
      (error) => settle({ status: 'failed', error })
    )
    return () => controller.abort()
  }, [api, attempt])

  const retry = () => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }

  if (state.status === 'loading') return <LoadingData />
  if (state.status === 'failed') return <DataUnavailable error={state.error} onRetry={retry} />
  // The name is fixed: the one saved in this browser may belong to someone else.
  return children({ userName: 'Friend', ...state.data, ...ACTIONS })
}

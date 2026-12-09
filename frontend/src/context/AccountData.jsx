// API mode: loads the signed-in account's data, keeps it in memory and saves changes to the backend.
// Nothing is shown until all of it has arrived, and nothing here reads or writes browser storage.
//
//   <AccountData>{(value) => ...}</AccountData>   `value` is what useApp() returns in this mode
//
// Data is loaded when this first appears, on Retry and after a change. It is also refreshed when the
// tab becomes visible, if the last load finished at least REFRESH_AFTER_MS ago. A refresh that fails
// leaves the data on screen as it was.
//
// Saving (see context/AccountWrites.js). Only modules in data/writableModules.js can be changed.
// If the lists cannot be loaded after a change, the data is marked stale and further changes are
// refused until a load succeeds.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { DataUnavailable, LoadingData } from '../components/auth/SessionStatus'
import { createActivityActions } from '../data/activityActions'
import { createAppointmentActions } from '../data/appointmentActions'
import { createBillActions } from '../data/billActions'
import { createDocumentActions } from '../data/documentActions'
import { loadAccountData } from '../data/loadAccountData'
import { createReminderActions } from '../data/reminderActions'
import { createSubscriptionActions } from '../data/subscriptionActions'
import { createTaskActions } from '../data/taskActions'
import { WRITABLE_MODULES } from '../data/writableModules'
import { IGNORED, describeFailure, fieldsToSend, describeNotSent, failed } from '../data/writes'
import { AccountWritesContext } from './AccountWrites'

const REFRESH_AFTER_MS = 60_000

const ignore = () => {}

// The same actions as the LocalStorage data layer. These do nothing yet: each integration step
// replaces its own (the data/*Actions.js files), and until then the controls that call them are
// disabled.
const ACTIONS = Object.freeze(
  Object.fromEntries(
    [
      'setUserName',
      'resetAllData',
    ].map((name) => [name, ignore])
  )
)

export default function AccountData({ children }) {
  const { api, isLeaving, user } = useAuth()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState({ status: 'loading' })
  // When the last load finished, successful or not. The data on screen is never newer than this, so
  // one time covers both "the data is old enough" and "the last attempt was long enough ago".
  const finishedAt = useRef(0)

  // ----- Loading -----
  // The newest load: { controller, running, done }. Starting one cancels the one before, so an older
  // answer can never replace a newer one.
  const loading = useRef(null)
  // The newest data loaded, for an action that has to check it at the moment it runs.
  const dataRef = useRef(null)

  // `stale` is also kept in a ref: a change asked for right after a failed load must already be refused.
  const staleRef = useRef(null)
  const [stale, setStaleState] = useState(null)
  const setStale = useCallback((next) => {
    staleRef.current = next
    setStaleState(next)
  }, [])

  // Resolves with null once the new data is on screen, otherwise with the error. A load that was
  // replaced by a newer one resolves with the newer one's result.
  const reload = useCallback(() => {
    loading.current?.controller.abort()
    const load = { controller: new AbortController(), running: true }
    loading.current = load
    const { signal } = load.controller

    const finish = (data, error) => {
      if (loading.current !== load) return loading.current.done
      load.running = false
      if (signal.aborted) return error // this component is going away
      finishedAt.current = Date.now()
      if (error) {
        if (staleRef.current) setStale({ ...staleRef.current, error })
        return error
      }
      dataRef.current = data
      setState({ status: 'ready', data })
      setStale(null)
      return null
    }

    load.done = loadAccountData(api, { signal }).then(
      (data) => finish(data),
      (error) => finish(undefined, error)
    )
    return load.done
  }, [api, setStale])

  // Depends on nothing else about the account: a session recheck must not load the data again.
  useEffect(() => {
    let current = true
    reload().then((error) => {
      if (current && error) setState({ status: 'failed', error })
    })
    return () => {
      current = false
      loading.current.controller.abort()
    }
  }, [reload, attempt])

  // ----- Saving -----
  // The changes on their way: key -> AbortController.
  const pending = useRef(new Map())
  // Fields of an item whose edit was not confirmed: key -> Set of field names. They are sent again by
  // the item's next edit, and forgotten once an edit of it is confirmed. Kept in memory only, so
  // signing out or switching accounts (which removes this component) forgets them.
  const unconfirmed = useRef(new Map())
  const [savingKeys, setSavingKeys] = useState(() => new Set())
  const mounted = useRef(false)

  // Signing out, or switching accounts, removes this component: changes on their way are cancelled,
  // and nothing asked for afterwards is sent (it would go out with the next account's token).
  useEffect(() => {
    mounted.current = true
    const requests = pending.current
    const remembered = unconfirmed.current
    return () => {
      mounted.current = false
      for (const controller of requests.values()) controller.abort()
      requests.clear()
      remembered.clear()
      loading.current?.controller.abort()
    }
  }, [])

  const write = useCallback(
    async ({ module, key, method, path, body, prepare, onFailure }) => {
      // Nothing is saved once sign-out has begun, although this stays on screen until it is done.
      if (!mounted.current || isLeaving() || pending.current.has(key)) return IGNORED
      if (!WRITABLE_MODULES.includes(module)) return failed('Not saved. This cannot be changed yet.')
      const locked = () => failed('Not saved. Changes are locked until your data reloads.')
      if (staleRef.current) return locked()

      const controller = new AbortController()
      pending.current.set(key, controller)
      setSavingKeys(new Set(pending.current.keys()))
      try {
        // A step that must succeed before the change is sent. The change counts as on its way during it.
        if (prepare) {
          try {
            await prepare(controller.signal)
          } catch (error) {
            if (!mounted.current || (error.status === 401 && error.code === 'UNAUTHORIZED')) return IGNORED
            return failed(describeNotSent(error))
          }
          // Signing out, or locked by another change, while waiting: nothing more is sent. There must
          // be no `await` between this check and the request below.
          if (!mounted.current || isLeaving()) return IGNORED
          if (staleRef.current) return locked()
        }

        let answer
        let failure
        try {
          answer = await api.request(path, { method, body, signal: controller.signal })
        } catch (error) {
          // A refused token has already ended the session (AuthContext).
          if (error.status === 401 && error.code === 'UNAUTHORIZED') return IGNORED
          failure = describeFailure(error)
          onFailure?.(failure)
        }
        if (!mounted.current) return IGNORED

        // The change is never sent a second time. Only the lists are asked for again.
        let loadError = null
        if (!failure || failure.reload) loadError = await reload()
        if (!mounted.current) return IGNORED
        // The first reason is kept: a later change must not hide that an earlier one was saved.
        if (loadError && !staleRef.current) {
          setStale({ outcome: failure ? failure.outcome : 'saved', error: loadError })
        }

        if (failure) return failed(failure.message, failure.fields)
        return { status: 'saved', answer, stale: Boolean(loadError) }
      } finally {
        if (pending.current.get(key) === controller) {
          pending.current.delete(key)
          if (mounted.current) setSavingKeys(new Set(pending.current.keys()))
        }
      }
    },
    [api, isLeaving, reload, setStale]
  )


  const edit = useCallback(
    ({ module, key, path, before, values }) => {
      const body = fieldsToSend(before, values, unconfirmed.current.get(key))
      if (Object.keys(body).length === 0) return Promise.resolve({ status: 'saved', unchanged: true, stale: false })
      const onFailure = (failure) => {
        if (failure.outcome !== 'unknown') return
        unconfirmed.current.set(key, new Set([...(unconfirmed.current.get(key) ?? []), ...Object.keys(body)]))
      }
      return write({ module, key, method: 'PATCH', path, body, onFailure }).then((outcome) => {
        if (outcome.status === 'saved') unconfirmed.current.delete(key)
        return outcome
      })
    },
    [write]
  )

  const writes = useMemo(
    () => ({ write, edit, reload, stale, isSaving: (key) => savingKeys.has(key) }),
    [write, edit, reload, stale, savingKeys]
  )

  const billActions = useMemo(() => createBillActions({ api, write, edit }), [api, write, edit])
  const documentActions = useMemo(() => createDocumentActions({ write, edit }), [write, edit])
  const subscriptionActions = useMemo(
    () =>
      createSubscriptionActions({
        write,
        edit,
        isPending: (key) => pending.current.has(key),
        getSubscriptions: () => dataRef.current?.subscriptions ?? [],
      }),
    [write, edit]
  )

  const taskActions = useMemo(
    () => createTaskActions({ api, write, edit, isPending: (key) => pending.current.has(key) }),
    [api, write, edit]
  )
  const appointmentActions = useMemo(
    () => createAppointmentActions({ write, edit, isPending: (key) => pending.current.has(key) }),
    [write, edit]
  )

  const reminderActions = useMemo(
    () => createReminderActions({ api, write, isPending: (key) => pending.current.has(key) }),
    [api, write]
  )
  const activityActions = useMemo(() => createActivityActions({ write }), [write])

  // ----- Refresh -----
  // Only while data is on screen: after a failed first load there is Retry, which never waits.
  const ready = state.status === 'ready'
  useEffect(() => {
    if (!ready) return undefined
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      // a change on its way loads the data itself
      if (loading.current.running || pending.current.size > 0) return
      if (Date.now() - finishedAt.current < REFRESH_AFTER_MS) return
      reload() // a failure keeps what is on screen
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [ready, reload])

  const retry = () => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }

  if (state.status === 'loading') return <LoadingData />
  if (state.status === 'failed') return <DataUnavailable error={state.error} onRetry={retry} />
  return (
    <AccountWritesContext.Provider value={writes}>
      {/* The name is the account's: the one saved in this browser may belong to someone else. */}
      {children({
        userName: user?.name ?? 'Friend',
        ...state.data,
        ...ACTIONS,
        ...billActions,
        ...documentActions,
        ...subscriptionActions,
        ...taskActions,
        ...appointmentActions,
        ...reminderActions,
        ...activityActions,
      })}
    </AccountWritesContext.Provider>
  )
}

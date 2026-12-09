// The signed-in state of API mode: restoring a session, signing in and out, and noticing when the
// backend no longer accepts the token. Nothing here reads or writes LocalStorage.
//
//   status: 'checking'     a saved token is being verified
//           'signedOut'
//           'signedIn'     `user` is the backend account
//           'unavailable'  there is a token, but the server could not be asked about it
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import { createDataSource } from '../data/dataSource'
import { createSessionStore, isSession } from './session'

const AuthContext = createContext(null)

export const NOTICES = Object.freeze({
  expired: { tone: 'warning', text: 'Your session has ended. Please sign in again.' },
  signedOut: { tone: 'info', text: 'You have signed out on all devices.' },
  logoutFailed: {
    tone: 'warning',
    text: 'You have been signed out of this tab, but the server did not confirm it. Your session may still be active on the server and on other devices.',
  },
})

const LONGEST_TIMER = 2 ** 31 - 1 // longer delays make setTimeout fire at once

const isUser = (user) => !!user && typeof user.name === 'string'

const unreadable = () => new ApiError({ code: 'INVALID_RESPONSE', message: 'The server sent an answer that could not be read' })

export function AuthProvider({ children, clientOptions, sessionStore }) {
  const unauthorized = useRef(null)
  const [{ store, api }] = useState(() => {
    const store = sessionStore ?? createSessionStore()
    const { apiClient } = createDataSource({
      mode: 'api',
      clientOptions: {
        ...clientOptions,
        getToken: () => store.read()?.token,
        onUnauthorized: (token) => unauthorized.current?.(token),
      },
    })
    return { store, api: apiClient }
  })

  // `forgetPage`: after a deliberate sign-out, the next person is not sent to the last page.
  const [state, setState] = useState(() => ({
    status: store.read() ? 'checking' : 'signedOut',
    user: null,
    notice: null,
    forgetPage: false,
  }))
  const [signingOut, setSigningOut] = useState(false)
  const leaving = useRef(false)

  const endSession = useCallback(
    (notice, { forgetPage = false } = {}) => {
      store.clear()
      setState({ status: 'signedOut', user: null, notice, forgetPage })
    },
    [store]
  )

  // A refusal counts only for the token still in use: a late answer must not end a newer session.
  // While signing out, logout() decides what happens.
  unauthorized.current = (token) => {
    if (!leaving.current && store.read()?.token === token) endSession(NOTICES.expired)
  }

  // Asks the backend who the saved token belongs to. `quiet` is for rechecks while the app is in use:
  // a server that cannot be reached then changes nothing, so open forms are not lost.
  const verify = useCallback(
    async ({ quiet = false } = {}) => {
      const token = store.read()?.token
      if (!token) return
      const stale = () => leaving.current || store.read()?.token !== token
      try {
        const user = (await api.get('/auth/me'))?.user
        if (!isUser(user)) throw unreadable()
        if (!stale()) setState({ status: 'signedIn', user, notice: null, forgetPage: false })
      } catch {
        // A refused token has already been handled through onUnauthorized.
        if (!quiet && !stale()) setState((prev) => ({ ...prev, status: 'unavailable' }))
      }
    },
    [api, store]
  )

  useEffect(() => {
    if (state.status === 'checking') verify()
  }, [state.status, verify])

  // While signed in, ask again when the tab is looked at again (the session may have been ended
  // elsewhere) and when the token should have expired. The server decides, not this computer's clock.
  useEffect(() => {
    if (state.status !== 'signedIn') return undefined
    const recheck = () => verify({ quiet: true })
    const onVisible = () => {
      if (document.visibilityState === 'visible') recheck()
    }
    document.addEventListener('visibilitychange', onVisible)
    const wait = Date.parse(store.read()?.expiresAt) - Date.now()
    const timer = wait > 0 ? setTimeout(recheck, Math.min(wait + 1000, LONGEST_TIMER)) : undefined
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      clearTimeout(timer)
    }
  }, [state.status, store, verify])

  const startSession = useCallback(
    (session) => {
      if (!isSession(session) || !isUser(session.user)) throw unreadable()
      store.write(session)
      setState({ status: 'signedIn', user: session.user, notice: null, forgetPage: false })
    },
    [store]
  )

  // Only the fields the backend expects are sent: it refuses any other.
  const login = useCallback(
    async ({ email, password }) => startSession(await api.post('/auth/login', { body: { email: email.trim(), password } })),
    [api, startSession]
  )

  const register = useCallback(
    async ({ name, email, password }) =>
      startSession(await api.post('/auth/register', { body: { name: name.trim(), email: email.trim(), password } })),
    [api, startSession]
  )

  // Ends every session of the account. This tab is signed out even if the server cannot be told.
  const logout = useCallback(async () => {
    if (leaving.current) return
    leaving.current = true
    setSigningOut(true)
    let notice = NOTICES.signedOut
    try {
      await api.post('/auth/logout')
    } catch {
      notice = NOTICES.logoutFailed
    }
    leaving.current = false
    setSigningOut(false)
    endSession(notice, { forgetPage: true })
  }, [api, endSession])

  // Saves a new account name (PATCH /api/auth/me) and shows the one the server answers with. Rejects
  // with the request's error, so the caller can say whether the change may have been saved. Nothing
  // changes if the session ended meanwhile: the answer then belongs to no one.
  const updateName = useCallback(
    async (name) => {
      if (leaving.current || !store.read()) return null
      const token = store.read().token
      const user = (await api.patch('/auth/me', { body: { name: name.trim() } }))?.user
      if (!isUser(user)) throw unreadable()
      if (leaving.current || store.read()?.token !== token) return null
      setState((prev) => (prev.status === 'signedIn' ? { ...prev, user } : prev))
      return user
    },
    [api, store]
  )

  const retry = useCallback(() => setState((prev) => ({ ...prev, status: 'checking' })), [])

  // True from the moment sign-out begins, and once the session has ended for any reason. Unlike
  // `signingOut` it is current at once, so a save can ask right before it sends.
  const isLeaving = useCallback(() => leaving.current || !store.read(), [store])

  const value = useMemo(
    () => ({ ...state, signingOut, api, login, register, logout, updateName, retry, isLeaving }),
    [state, signingOut, api, login, register, logout, updateName, retry, isLeaving]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// null in LocalStorage mode, where there are no accounts.
export const useAuth = () => useContext(AuthContext)

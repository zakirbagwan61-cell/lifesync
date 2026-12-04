// Decides what is shown, depending on the data source.
//   local (default): the app itself, exactly as without this file.
//   api:             sign-in and registration first; the app only once signed in.
// The app (and with it the LocalStorage data layer) is not started before sign-in.
import { useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { DATA_SOURCES, resolveDataSource } from '../data/dataSource'
import { AuthProvider, useAuth } from './AuthContext'
import Login from '../pages/Login'
import Register from '../pages/Register'
import { CheckingSession, ServerUnavailable } from '../components/auth/SessionStatus'

const AUTH_PAGES = { '/login': Login, '/register': Register }

const pageOf = (pathname) => pathname.replace(/\/+$/, '').toLowerCase() || '/'

// Only an address inside the app is accepted as the page to return to.
export function safeReturnPath(from) {
  if (typeof from !== 'string' || !/^\/(?![/\\])/.test(from)) return '/'
  return AUTH_PAGES[pageOf(from.split(/[?#]/)[0])] ? '/' : from
}

function AuthGate({ children }) {
  const { status, forgetPage } = useAuth()
  const { pathname, search, hash, state } = useLocation()
  const AuthPage = AUTH_PAGES[pageOf(pathname)]

  if (status === 'checking') return <CheckingSession />
  if (status === 'unavailable') return <ServerUnavailable />
  if (status === 'signedOut') {
    if (AuthPage) return <AuthPage />
    return <Navigate to="/login" replace state={forgetPage ? null : { from: pathname + search + hash }} />
  }
  if (AuthPage) return <Navigate to={safeReturnPath(state?.from)} replace />
  return children
}

export default function AuthRoot({ children, dataSource = import.meta.env.VITE_DATA_SOURCE, clientOptions, sessionStore }) {
  const [mode] = useState(() => resolveDataSource(dataSource))
  if (mode !== DATA_SOURCES.API) return children
  return (
    <AuthProvider clientOptions={clientOptions} sessionStore={sessionStore}>
      <AuthGate>{children}</AuthGate>
    </AuthProvider>
  )
}

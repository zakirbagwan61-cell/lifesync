// Full-screen cards of API mode: while a saved session is verified or the account's data loads, and
// when the server cannot be asked.
import { useAuth } from '../../auth/AuthContext'
import { ConfirmProvider, useConfirm } from '../../context/ConfirmContext'
import { AuthCard } from './AuthLayout'

// Signing out ends every session of the account, so it is always confirmed first.
export async function confirmSignOut(confirm, logout, beforeLogout) {
  const ok = await confirm({
    title: 'Sign out of all devices?',
    message:
      'This ends every session of your account, on this device and all others. Data saved in this browser is not removed.',
    confirmLabel: 'Sign out everywhere',
  })
  if (!ok) return
  beforeLogout?.()
  await logout()
}

export function CheckingSession() {
  return (
    <AuthCard title="Signing you in">
      <p className="muted" role="status">
        Checking your session…
      </p>
    </AuthCard>
  )
}

function UnavailableActions({ onRetry }) {
  const { logout, signingOut } = useAuth()
  const confirm = useConfirm()
  return (
    <div className="form-actions form-actions-center">
      <button type="button" className="btn-secondary" disabled={signingOut} onClick={() => confirmSignOut(confirm, logout)}>
        {signingOut ? 'Signing out…' : 'Sign out'}
      </button>
      <button type="button" className="btn-primary" disabled={signingOut} onClick={onRetry}>
        Retry
      </button>
    </div>
  )
}

function FailureCard({ title, message, onRetry }) {
  return (
    <AuthCard title={title}>
      <p role="alert">{message}</p>
      {/* the app's own popup provider is not running yet on this screen */}
      <ConfirmProvider>
        <UnavailableActions onRetry={onRetry} />
      </ConfirmProvider>
    </AuthCard>
  )
}

export function ServerUnavailable() {
  const { retry } = useAuth()
  return (
    <FailureCard
      title="Can't reach the server"
      message="Your session could not be checked. Make sure the server is running, then try again."
      onRetry={retry}
    />
  )
}

export function LoadingData() {
  return (
    <AuthCard title="Loading your data">
      <p className="muted" role="status">
        Getting your account&apos;s data…
      </p>
    </AuthCard>
  )
}

// Never quotes the server's own message or any of the data.
function describeLoadError({ code, retryAfter }) {
  if (code === 'TOO_MANY_REQUESTS') {
    const wait = retryAfter ? `about ${retryAfter} ${retryAfter === 1 ? 'second' : 'seconds'}` : 'a moment'
    return `Too many requests. Wait ${wait}, then try again.`
  }
  if (code === 'INVALID_RESPONSE') return 'The server sent data that could not be read, so nothing is shown.'
  return 'Nothing is shown until everything has loaded. Make sure the server is running, then try again.'
}

export function DataUnavailable({ error, onRetry }) {
  return <FailureCard title="Couldn't load your data" message={describeLoadError(error)} onRetry={onRetry} />
}

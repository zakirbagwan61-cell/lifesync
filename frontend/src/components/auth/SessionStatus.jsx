// Shown while a saved session is verified, and when the server cannot be asked about it.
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

function UnavailableActions() {
  const { retry, logout, signingOut } = useAuth()
  const confirm = useConfirm()
  return (
    <div className="form-actions form-actions-center">
      <button type="button" className="btn-secondary" disabled={signingOut} onClick={() => confirmSignOut(confirm, logout)}>
        {signingOut ? 'Signing out…' : 'Sign out'}
      </button>
      <button type="button" className="btn-primary" disabled={signingOut} onClick={retry}>
        Retry
      </button>
    </div>
  )
}

export function ServerUnavailable() {
  return (
    <AuthCard title="Can't reach the server">
      <p role="alert">Your session could not be checked. Make sure the server is running, then try again.</p>
      {/* the app's own popup provider is not running yet on this screen */}
      <ConfirmProvider>
        <UnavailableActions />
      </ConfirmProvider>
    </AuthCard>
  )
}

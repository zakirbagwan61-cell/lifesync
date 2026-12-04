// API mode only: signing in does not yet move any data to the account, and this says so.
import { Info } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'

export default function LocalDataNotice() {
  if (!useAuth()) return null
  return (
    <div className="alert-banner local-data-notice" role="note">
      <Info size={18} aria-hidden="true" />
      <p>
        <strong>Your data is still stored only in this browser.</strong> It is not saved to your account, and anyone
        who signs in on this browser sees it.
      </p>
    </div>
  )
}

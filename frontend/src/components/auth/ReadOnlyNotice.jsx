// API mode only: says whose data is on screen, and that it cannot be changed.
import { Info } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'

export default function ReadOnlyNotice() {
  if (!useAuth()) return null
  return (
    <div className="alert-banner local-data-notice" role="note">
      <Info size={18} aria-hidden="true" />
      <p>
        <strong>Read-only: showing your account&apos;s data.</strong> Data saved in this browser is not shown or changed.
      </p>
    </div>
  )
}

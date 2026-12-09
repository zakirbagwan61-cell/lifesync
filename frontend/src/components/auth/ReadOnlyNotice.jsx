// API mode only: says whose data is on screen, and what of it can be changed.
import { Info } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'
import { MODULE_LABELS, WRITABLE_MODULES } from '../../data/writableModules'

export default function ReadOnlyNotice() {
  if (!useAuth()) return null
  const changeable = WRITABLE_MODULES.map((module) => MODULE_LABELS[module]).join(', ')
  return (
    <div className="alert-banner local-data-notice" role="note">
      <Info size={18} aria-hidden="true" />
      <p>
        <strong>{changeable ? "Showing your account's data." : "Read-only: showing your account's data."}</strong>{' '}
        {changeable && `You can change: ${changeable}. `}
        {changeable && 'Your name and Reset demo data are not available here yet. '}
        Data saved in this browser is not shown or changed.
      </p>
    </div>
  )
}

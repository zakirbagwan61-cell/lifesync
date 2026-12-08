// API mode only: shown when the data could not be loaded again after a change. Changes are locked
// until a load succeeds, and the change itself is never sent again.
import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useAccountWrites } from '../../context/AccountWrites'

const HEADLINES = {
  saved: 'Your change was saved, but the latest data could not be loaded.',
  refused: 'Your change was not saved, and the latest data could not be loaded.',
  unknown: 'Your change may or may not have been saved, and the latest data could not be loaded.',
}

export default function StaleDataNotice() {
  const writes = useAccountWrites()
  const [retrying, setRetrying] = useState(false)
  if (!writes?.stale) return null
  const { outcome, error } = writes.stale

  const retry = async () => {
    if (retrying) return
    setRetrying(true)
    await writes.reload()
    setRetrying(false)
  }

  return (
    <div className="alert-banner save-warning" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      <p>
        <strong>{HEADLINES[outcome]}</strong> Changes are locked until it loads.
        {error?.retryAfter ? ` Wait about ${error.retryAfter} seconds before trying again.` : ''}
      </p>
      <button type="button" className="btn-secondary btn-small" onClick={retry} aria-disabled={retrying || undefined}>
        {retrying ? 'Loading…' : 'Retry'}
      </button>
    </div>
  )
}

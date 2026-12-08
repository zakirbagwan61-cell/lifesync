// Whether a change is on its way, and what its control shows meanwhile. `key` names the item, for
// example "bills:<id>". In LocalStorage mode a change is saved at once, so nothing is ever saving.
import { useAccountWrites } from '../context/AccountWrites'

// Added to a control whose change is on its way. Not `disabled`, so the keyboard focus stays on it.
const SAVING = Object.freeze({ 'aria-disabled': true, 'data-saving': true, title: 'Saving…' })
const IDLE = Object.freeze({})

export default function useSaving() {
  const writes = useAccountWrites()
  const isSaving = (key) => Boolean(writes?.isSaving(key))
  const savingProps = (key) => (isSaving(key) ? SAVING : IDLE)
  return { isSaving, savingProps }
}

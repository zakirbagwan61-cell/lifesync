// Paying, reopening and deleting a bill, with what the user is told about each. Shared by the Bills
// page, the Reminders page and the Dashboard. In LocalStorage mode an action has saved as soon as it
// returns; in API mode the message waits for the server's answer.
import { useRef } from 'react'
import { useApp } from '../context/AppContext'
import { useAccountWrites } from '../context/AccountWrites'
import { useToast } from '../context/ToastContext'
import { billKey } from '../data/billActions'
import { whenSaved } from '../data/writes'

// Added to a control whose change is on its way. Not `disabled`, so the keyboard focus stays on it.
const SAVING = Object.freeze({ 'aria-disabled': true, 'data-saving': true, title: 'Saving…' })
const IDLE = Object.freeze({})

export default function useBillActions() {
  const { markBillPaid, reopenBill, deleteBill } = useApp()
  const writes = useAccountWrites()
  const toast = useToast()

  // An Undo button can be pressed a few seconds later, so it reads the newest function from here.
  const latest = useRef({})
  latest.current = { reopenBill }

  const isSaving = (key) => Boolean(writes?.isSaving(key))
  const savingProps = (key) => (isSaving(key) ? SAVING : IDLE)

  const sayFailed = (title) => ({ message }) => toast({ message: `"${title}": ${message}` })

  const reopen = (id, title) => whenSaved(latest.current.reopenBill(id), undefined, sayFailed(title))

  const remove = (id, title) => whenSaved(deleteBill(id), undefined, sayFailed(title))

  // Paying is one click, so it offers Undo (which also removes the automatic next-month copy of a
  // recurring bill). Undo is left out when the data could not be loaded again: changes are locked then.
  const pay = (id, title) => {
    if (isSaving(billKey(id))) return undefined
    return whenSaved(
      markBillPaid(id),
      (outcome) =>
        toast({
          message: `"${title}" marked as paid`,
          onAction: outcome?.stale ? undefined : () => reopen(id, title),
        }),
      sayFailed(title)
    )
  }

  return { pay, reopen, remove, isSaving, savingProps, sayFailed }
}

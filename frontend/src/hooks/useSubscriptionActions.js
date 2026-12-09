// Renewing, switching auto-renew and deleting a subscription, with what the user is told about each.
// Shared by the Subscriptions page, the Reminders page and the Dashboard. In LocalStorage mode an
// action has saved as soon as it returns; in API mode the message waits for the server's answer.
import { useRef } from 'react'
import { useApp } from '../context/AppContext'
import { useToast } from '../context/ToastContext'
import { subscriptionKey } from '../data/subscriptionActions'
import { whenSaved } from '../data/writes'
import useSaving from './useSaving'

export default function useSubscriptionActions() {
  const { subscriptions, renewSubscription, updateSubscription, deleteSubscription, undoRenewal } = useApp()
  const { isSaving, savingProps } = useSaving()
  const toast = useToast()

  // An Undo button can be pressed a few seconds later, so it reads the newest functions from here.
  const latest = useRef({})
  latest.current = { undoRenewal }

  const sayFailed = (name) => ({ message }) => toast({ message: `"${name}": ${message}` })

  // Renewing moves the date forward in one click, so it offers Undo. Undo puts the exact previous
  // date back (adding and subtracting months could shift a date like 31 Jan). In API mode the dates
  // come from the server's answer, and there is no Undo when the data could not be loaded again.
  const renew = (id, name) => {
    if (isSaving(subscriptionKey(id))) return undefined
    const previousDate = subscriptions.find((s) => s.id === id)?.nextRenewal
    return whenSaved(
      renewSubscription(id),
      (outcome) => {
        let undo
        if (!outcome) {
          undo = () => latest.current.undoRenewal(id, { previousRenewal: previousDate })
        } else {
          const previousRenewal = outcome.answer?.previousRenewal
          const renewedTo = outcome.answer?.subscription?.nextRenewal
          if (!outcome.stale && previousRenewal && renewedTo) {
            undo = () =>
              whenSaved(latest.current.undoRenewal(id, { previousRenewal, renewedTo }), undefined, sayFailed(name))
          }
        }
        toast({ message: `"${name}" marked as renewed`, onAction: undo })
      },
      sayFailed(name)
    )
  }

  // Takes the whole subscription: only the switched value is sent.
  const toggleAutoRenew = (sub) => {
    if (isSaving(subscriptionKey(sub.id))) return undefined
    return whenSaved(
      updateSubscription(sub.id, { autoRenew: !sub.autoRenew }, sub),
      undefined,
      sayFailed(sub.name)
    )
  }

  const remove = (id, name) => whenSaved(deleteSubscription(id), undefined, sayFailed(name))

  return { renew, toggleAutoRenew, remove, isSaving, savingProps, sayFailed }
}

import { useRef } from 'react'
import { useApp } from '../context/AppContext'
import { useToast } from '../context/ToastContext'
import useReadOnly from './useReadOnly'
import useBillActions from './useBillActions'
import useSaving from './useSaving'
import useSubscriptionActions from './useSubscriptionActions'
import useTaskActions from './useTaskActions'
import { billKey } from '../data/billActions'
import { snoozeKey } from '../data/reminderActions'
import { subscriptionKey } from '../data/subscriptionActions'
import { whenSaved } from '../data/writes'

// Text of the main action button for each kind of reminder.
export const DONE_LABEL = {
  bill: 'Mark paid',
  task: 'Mark done',
  appointment: 'Mark done',
  subscription: 'Mark renewed',
}

// The "finish" and "snooze" actions for a reminder, shared by the Reminders page and the
// Dashboard's Needs attention panel. Every action is one click and offers Undo.
// In API mode each button is locked or unlocked with its own module: use `doneProps(reminder)` and
// `snoozeProps(reminder)`. A snooze or an unsnooze of one reminder is never sent twice at once.
export default function useReminderActions() {
  const { snoozeReminder, unsnoozeReminder } = useApp()
  const sayFailed = (title) => ({ message }) => toast({ message: `"${title}": ${message}` })
  const toast = useToast()
  const bills = useBillActions()
  const subscriptions = useSubscriptionActions()
  const tasks = useTaskActions()
  const locks = {
    bill: useReadOnly('bills'),
    task: useReadOnly('tasks'),
    appointment: useReadOnly('appointments'),
    subscription: useReadOnly('subscriptions'),
  }
  const snoozes = useReadOnly('snoozes')
  const { isSaving, savingProps } = useSaving()

  // An Undo button can be pressed a few seconds later, so it reads the newest functions from here.
  const latest = useRef({})
  latest.current = { snoozeReminder, unsnoozeReminder }

  // Run the right action in the right module when the user finishes a reminder.
  const markDone = (r) => {
    if (locks[r.kind]?.readOnly) return
    if (r.kind === 'bill') {
      bills.pay(r.sourceId, r.title) // says what happened itself
      return
    }
    if (r.kind === 'subscription') {
      subscriptions.renew(r.sourceId, r.title) // says what happened itself
      return
    }
    if (r.kind === 'task' || r.kind === 'appointment') {
      tasks.markDone(r.kind, r.sourceId, r.title) // says what happened itself
    }
  }

  // Snoozing hides a reminder for a while; Undo brings it straight back.
  // In API mode the message waits for the server's answer. Undo is left out when the data could not
  // be loaded again: changes are locked then.
  const snooze = (r, days) => {
    if (snoozes.readOnly || isSaving(snoozeKey(r.id))) return undefined
    const undo = () =>
      whenSaved(latest.current.unsnoozeReminder(r.id, { undo: true }), undefined, sayFailed(r.title))
    return whenSaved(
      latest.current.snoozeReminder(r.id, days),
      (outcome) =>
        toast({
          message: `"${r.title}" snoozed for ${days === 30 ? '1 month' : days === 7 ? '1 week' : `${days} day${days === 1 ? '' : 's'}`}`,
          onAction: outcome?.stale ? undefined : undo,
        }),
      sayFailed(r.title)
    )
  }

  // Brings a snoozed reminder back. Nothing is said when it worked: the reminder leaves the Snoozed tab.
  const unsnooze = (r) => {
    if (snoozes.readOnly || isSaving(snoozeKey(r.id))) return undefined
    return whenSaved(latest.current.unsnoozeReminder(r.id), undefined, sayFailed(r.title))
  }

  // Spread on the reminder's buttons, after their other properties.
  const doneProps = (r) => ({
    ...locks[r.kind]?.lockProps,
    ...(r.kind === 'bill' ? bills.savingProps(billKey(r.sourceId)) : null),
    ...(r.kind === 'subscription' ? subscriptions.savingProps(subscriptionKey(r.sourceId)) : null),
    ...(r.kind === 'task' || r.kind === 'appointment' ? tasks.savingItemProps(r.kind, r.sourceId) : null),
  })

  // The snooze menu and the Unsnooze button of one reminder.
  const snoozeProps = (r) => ({ ...snoozes.lockProps, ...savingProps(snoozeKey(r.id)) })

  return { markDone, snooze, unsnooze, doneProps, snoozeProps }
}

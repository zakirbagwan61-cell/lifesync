import { useRef } from 'react'
import { useApp } from '../context/AppContext'
import { useToast } from '../context/ToastContext'
import useReadOnly from './useReadOnly'
import useBillActions from './useBillActions'
import useSubscriptionActions from './useSubscriptionActions'
import { billKey } from '../data/billActions'
import { subscriptionKey } from '../data/subscriptionActions'

// Text of the main action button for each kind of reminder.
export const DONE_LABEL = {
  bill: 'Mark paid',
  task: 'Mark done',
  appointment: 'Mark done',
  subscription: 'Mark renewed',
}

// What the Undo message says after each action.
const DONE_MESSAGE = {
  bill: 'marked as paid',
  task: 'marked as done',
  appointment: 'marked as done',
  subscription: 'marked as renewed',
}

// The "finish" and "snooze" actions for a reminder, shared by the Reminders page and the
// Dashboard's Needs attention panel. Every action is one click and offers Undo.
// In API mode each button is locked or unlocked with its own module: use `doneProps` and `snoozeProps`.
export default function useReminderActions() {
  const { snoozeReminder, unsnoozeReminder, toggleTask, toggleAppointment } = useApp()
  const toast = useToast()
  const bills = useBillActions()
  const subscriptions = useSubscriptionActions()
  const locks = {
    bill: useReadOnly('bills'),
    task: useReadOnly('tasks'),
    appointment: useReadOnly('appointments'),
    subscription: useReadOnly('subscriptions'),
  }
  const snoozes = useReadOnly('snoozes')

  // An Undo button can be pressed a few seconds later, so it reads the newest functions from here.
  const latest = useRef({})
  latest.current = { toggleTask, toggleAppointment, unsnoozeReminder }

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
    let undo
    if (r.kind === 'task') {
      toggleTask(r.sourceId)
      undo = () => latest.current.toggleTask(r.sourceId) // toggling again puts it back to pending
    } else if (r.kind === 'appointment') {
      toggleAppointment(r.sourceId)
      undo = () => latest.current.toggleAppointment(r.sourceId)
    } else return
    toast({ message: `"${r.title}" ${DONE_MESSAGE[r.kind]}`, onAction: undo })
  }

  // Snoozing hides a reminder for a while; Undo brings it straight back.
  const snooze = (r, days) => {
    if (snoozes.readOnly) return
    snoozeReminder(r.id, days)
    toast({
      message: `"${r.title}" snoozed for ${days === 30 ? '1 month' : days === 7 ? '1 week' : `${days} day${days === 1 ? '' : 's'}`}`,
      onAction: () => latest.current.unsnoozeReminder(r.id),
    })
  }

  // Spread on the reminder's buttons, after their other properties.
  const doneProps = (r) => ({
    ...locks[r.kind]?.lockProps,
    ...(r.kind === 'bill' ? bills.savingProps(billKey(r.sourceId)) : null),
    ...(r.kind === 'subscription' ? subscriptions.savingProps(subscriptionKey(r.sourceId)) : null),
  })

  return { markDone, snooze, doneProps, snoozeProps: snoozes.lockProps }
}

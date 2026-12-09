// The subscription actions of API mode: the same names as in the LocalStorage data layer, but each
// sends one request through the write layer (context/AccountWrites.js) and returns a promise of its
// outcome. The server moves the renewal date and logs the activity itself.
import { failed } from './writes'

export const NEW_SUBSCRIPTION_KEY = 'subscriptions:new'
// One key for every change to a subscription, so two of them can never be on their way at once.
export const subscriptionKey = (id) => `subscriptions:${id}`

const subscriptionPath = (id) => `/subscriptions/${encodeURIComponent(id)}`

// `isPending(key)` and `getSubscriptions()` answer for this moment, not for the last render: an Undo
// button keeps the functions it was given some seconds earlier.
export function createSubscriptionActions({ write, edit, isPending, getSubscriptions }) {
  const change = (id, request) => write({ module: 'subscriptions', key: subscriptionKey(id), ...request })

  return {
    addSubscription: (values) =>
      write({ module: 'subscriptions', key: NEW_SUBSCRIPTION_KEY, method: 'POST', path: '/subscriptions', body: values }),
    // `before` is the subscription as it was when the change was made: only what differs is sent.
    updateSubscription: (id, values, before) =>
      edit({ module: 'subscriptions', key: subscriptionKey(id), path: subscriptionPath(id), before, values }),
    deleteSubscription: (id) => change(id, { method: 'DELETE', path: subscriptionPath(id) }),
    // Each request adds one more billing cycle, so it is never sent again by itself.
    renewSubscription: (id) => change(id, { method: 'PATCH', path: `${subscriptionPath(id)}/renew` }),
    // Puts back the date from before a renewal, but only while the loaded date is still the one that
    // renewal gave. The server cannot check this, so a change made elsewhere a moment ago is not seen.
    undoRenewal: async (id, { previousRenewal, renewedTo }) => {
      if (isPending(subscriptionKey(id))) {
        return failed('Not undone. A renewal or another change to this subscription is still being saved.')
      }
      const current = getSubscriptions().find((s) => s.id === id)
      if (!current) return failed('Not undone. That subscription no longer exists.')
      if (current.nextRenewal !== renewedTo) {
        return failed('Not undone. The renewal date has changed since this renewal.')
      }
      return change(id, { method: 'PATCH', path: subscriptionPath(id), body: { nextRenewal: previousRenewal } })
    },
  }
}

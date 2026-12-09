// The bill actions of API mode: the same names as in the LocalStorage data layer, but each sends one
// request through the write layer (context/AccountWrites.js) and returns a promise of its outcome.
// The server logs the activity and creates or removes next month's bill itself.
import { createTimeZoneStep } from './timeZone'

export const NEW_BILL_KEY = 'bills:new'
// One key for every change to a bill, so two of them can never be on their way at once.
export const billKey = (id) => `bills:${id}`

const billPath = (id) => `/bills/${encodeURIComponent(id)}`

export function createBillActions({ api, write, edit }) {
  // Saved before a payment (data/timeZone.js). This is the only request outside /bills.
  const sendTimeZone = createTimeZoneStep(api)

  const change = (id, request) => write({ module: 'bills', key: billKey(id), ...request })

  return {
    addBill: (values) => write({ module: 'bills', key: NEW_BILL_KEY, method: 'POST', path: '/bills', body: values }),
    // `before` is the bill as the form was opened with it: only what differs from that is sent.
    updateBill: (id, values, before) =>
      edit({ module: 'bills', key: billKey(id), path: billPath(id), before, values }),
    deleteBill: (id) => change(id, { method: 'DELETE', path: billPath(id) }),
    markBillPaid: (id) => change(id, { method: 'PATCH', path: `${billPath(id)}/pay`, prepare: sendTimeZone }),
    reopenBill: (id) => change(id, { method: 'PATCH', path: `${billPath(id)}/reopen` }),
  }
}

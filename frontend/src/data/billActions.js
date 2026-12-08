// The bill actions of API mode: the same names as in the LocalStorage data layer, but each sends one
// request through the write layer (context/AccountWrites.js) and returns a promise of its outcome.
// The server logs the activity and creates or removes next month's bill itself.

export const NEW_BILL_KEY = 'bills:new'
// One key for every change to a bill, so two of them can never be on their way at once.
export const billKey = (id) => `bills:${id}`

const billPath = (id) => `/bills/${encodeURIComponent(id)}`

export function createBillActions({ api, write, edit }) {
  // The server dates a payment in the time zone saved on the account, so the browser's zone is saved
  // first. This is the only request outside /bills. A zone name the server does not know is left as it
  // was: it must not make paying impossible.
  const sendTimeZone = async (signal) => {
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
    if (!timeZone) return
    try {
      await api.request('/auth/me', { method: 'PATCH', body: { timeZone }, signal })
    } catch (error) {
      if (error.code !== 'VALIDATION_ERROR') throw error
    }
  }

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

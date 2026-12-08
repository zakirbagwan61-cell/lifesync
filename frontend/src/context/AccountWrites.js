// How API mode saves changes. Provided by AccountData; null in LocalStorage mode.
//
//   write({ module, key, method, path, body })  sends one change, then loads every list again
//                                               `prepare(signal)`, if given, must succeed first
//   edit({ module, key, path, before, values }) a PATCH of the changed fields; none: nothing is sent
//   isSaving(key)                               `key` names the item, for example "bills:<id>"
//   stale                                       null, or why the data on screen may be out of date:
//                                               { outcome: 'saved' | 'refused' | 'unknown', error }
//   reload()                                    loads every list again; resolves with null or the error
//
// `write` and `edit` resolve with an outcome (data/writes.js) and never reject.
import { createContext, useContext } from 'react'

export const AccountWritesContext = createContext(null)

export const useAccountWrites = () => useContext(AccountWritesContext)

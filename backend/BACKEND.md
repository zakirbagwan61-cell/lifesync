# LifeSync Backend: Phase-wise Plan

**Stack:** Node.js + Express. MongoDB Atlas with Mongoose is added last (Phase 13).

**Approach:** build every feature first on a temporary in-memory data layer, then swap in MongoDB without changing routes, controllers or services.

> **Temporary storage is not persistence.** Until Phase 13 is complete, **all backend data is lost when the server restarts**, and the backend must not be used for real data.

**Rule:** one phase at a time, each ending with passing tests. The frontend uses LocalStorage by default. Its optional [API mode](../frontend/FRONTEND.md#api-mode-and-accounts) signs in through this API, reads the account's data and changes its bills, documents, subscriptions, tasks, appointments, reminder snoozes and activity history; changing the other data is later frontend work. Backend phase numbers no longer pair with frontend phase numbers.

The routes, inputs, answers, error codes and limits are described in the [API guide](API.md).

---

## Running the backend

Node.js 24 is what the project and CI use (see `.nvmrc`). All commands run from the `backend` folder.

| Command | What it does |
|---|---|
| `npm ci` | Install exactly the versions in `package-lock.json` |
| `npm run dev` | Start the server and restart it when files change |
| `npm start` | Start the server |
| `npm run lint` | Check the code with ESLint |
| `npm test` | Run all tests; no database is needed |

No `.env` file is needed for development. To change a setting, copy `.env.example` to `.env`. The server listens on `127.0.0.1:5000`. Without `JWT_SECRET` a temporary one is made, so everyone is signed out at each restart.

GitHub Actions runs `npm ci`, lint and tests on pull requests and on pushes to `main` (`.github/workflows/backend-ci.yml`).

---

## Architecture

```
route -> auth + validation -> controller -> service (rules) -> repository -> storage
                                                                              |- memory (now)
                                                                              '- MongoDB (Phase 13)
```

- Only repositories touch stored data. They are asynchronous, use text IDs and limit every record to its owner.
- Steps that must succeed or fail together run in `store.transaction(...)`. MongoDB may retry a transaction, so the work inside it must be safe to run again.
- The shared repository tests (`test-support/repositoryContract.js`) must pass for memory and, later, MongoDB.
- `DATA_STORE=memory` is the default and is refused when `NODE_ENV=production`.

## Folder structure

Files are created only in the phase that needs them.

```
backend/
├── package.json
├── eslint.config.js
├── .env.example
├── API.md                   the API guide
├── src/
│   ├── server.js            starts the server
│   ├── app.js               Express app, middleware, route mounting
│   ├── config/              environment variables, database connection
│   ├── data/                storage interface, memory/ now, mongo/ in Phase 13
│   ├── services/            business rules
│   ├── controllers/         one per module: request in, response out
│   ├── routes/              one per module: the URLs
│   ├── middleware/          validation, authentication, limits, headers, request log, errors
│   ├── validation/          shared field rules
│   └── utils/               dates, logging and other helpers
├── test-support/            shared tests and test helpers
└── test/
```

## Rules that must match the frontend

- "Today" follows the user's time zone, stored in the profile (default `Asia/Kolkata`).
- Same required fields, lengths, categories, date limits (1900 to 2100) and amount limit (₹1 crore, two decimals) as the forms.
- Clients cannot set the record owner, payment status or payment date through create or update requests.
- Paying a recurring bill creates next month's bill. Reopening removes that copy only if it is unchanged. The backend identifies it by a stored link (see Phase 4), so a bill the user added is never removed.
- Money totals are calculated in paise to avoid rounding errors.
- Activity keeps the latest 200 entries per user.

---

## Phase 1: Server foundation
- [x] Express app, environment checks, CORS, central error handler, consistent JSON responses
- [x] `GET /api/health` and automated tests
- [x] MongoDB connection helpers (`config/db.js`), kept for Phase 13
- [ ] Live Atlas connection check (moved to Phase 13)

## Phase 2: Core and temporary storage
- [x] `DATA_STORE` setting, refused in production when set to memory
- [x] Repository interface, memory implementation, transactions and shared tests
- [x] Validation framework with per-field error messages
- [x] Time-zone aware date helpers
- [x] Activity recording service
- [x] Health route reports the storage type and that it is temporary

**Done when:** the server runs without MongoDB and the tests pass.

## Phase 3: Authentication and users
- [x] Register, log in, log out, read and update profile (name, time zone), change password, delete account (with password confirmation)
- [x] Passwords stored only as `bcryptjs` hashes (8 characters minimum, 72 bytes maximum)
- [x] 1-day login token sent in the `Authorization` header; logout and password change end all sessions
- [x] Authentication middleware, generic login errors, rate limits on login, registration, password change and account deletion (extended in Phase 12)

**Done when:** protected routes reject missing, expired and revoked tokens.

## Phase 4: Bills and payments
- [x] Create, read, update (`PATCH`), delete under `/api/bills`, with status and category filters
- [x] `PATCH /:id/pay`, `PATCH /:id/reopen`, payment history at `/history`; repeating either returns `409`
- [x] Monthly recurrence, safe against double payment; activity entries
- [x] The next month's bill is linked to the paid one: only that bill can be removed on reopening, and paying again adds no copy while it exists. No bill is created after 2100.

## Phase 5: Documents
- [x] CRUD (`PATCH` for updates) under `/api/documents`, with a type filter; the owner gets the full document number
- [x] Computed `expiryStatus` (valid, expiring within 60 days including today, expired) and `daysUntilExpiry`, from the user's time zone; activity entries
- [x] An update checks the dates as they will be after the change; empty dates and notes are `""`
- [ ] Document numbers are unencrypted in temporary storage until Phase 13

## Phase 6: Subscriptions
- [x] CRUD (`PATCH` for updates) under `/api/subscriptions`, with a billing-cycle filter; fields `name`, `cost`, `cycle`, `nextRenewal`, `autoRenew` as in the frontend
- [x] `PATCH /:id/renew` moves the date forward by exactly one cycle (one month or twelve), however overdue; past 2100 it returns `409 SUBSCRIPTION_RENEWAL_LIMIT`; the response includes `previousRenewal` for Undo
- [x] Computed `renewalState` (overdue, today, soon within 7 days, upcoming), `daysUntilRenewal`, `monthlyCost`, `yearlyCost`, from the user's time zone
- [x] `/summary`: monthly and yearly totals (in paise, rounded once), totals per cycle, renewing within 7 days, overdue count; activity entries
- [x] `autoRenew` is only a stored flag. Nothing renews by itself, because there is no scheduler.
- [ ] Month-end dates can drift (31 Jan renews to 28 Feb, then 28 Mar), as in the frontend
- [x] **Concurrency in temporary storage:** the memory store runs transactions one after another. Two renew requests sent at the same time are therefore serialized, and each advances the date by one cycle (two cycles in total). Nothing is lost or duplicated. The renewal still saves with `expect: { nextRenewal }`, so a changed date gives `409 SUBSCRIPTION_CHANGED`; with memory storage this only happens if the date changes between the read and the save. The `expect` check is kept for the future MongoDB repository.

## Phase 7: Tasks and appointments
- [x] CRUD (`PATCH` for updates) under `/api/tasks` and `/api/appointments`, as two separate modules; the server sets `completed` and `completedAt`
- [x] `PATCH /:id/complete` and `/:id/reopen` for each; repeating either returns `409` (`TASK_ALREADY_COMPLETED`, `TASK_NOT_COMPLETED`, `APPOINTMENT_ALREADY_COMPLETED`, `APPOINTMENT_NOT_COMPLETED`)
- [x] Status filter (`pending` includes overdue, `overdue`, `completed`; no filter returns everything) and, for tasks, a priority filter; sorted as the frontend does (tasks: deadline then priority; appointments: date then time)
- [x] Computed `dueState` (completed, overdue, soon within 2 days including today, pending) from the user's time zone; an appointment is overdue by its date only, never its time; activity entries
- [x] A completed item can still be edited and stays completed; `completedAt` is a date in the user's time zone

## Phase 8: Activity and reminders
- [x] `GET /api/activity` (newest first, `?type=` filter) and `DELETE /api/activity`, which clears the whole history (no type scope) after confirming the session is still valid; clearing is not recorded
- [x] `GET /api/reminders` (overdue, upcoming, snoozed, completed with `counts`; completed capped at the 50 most recent; `?kind=` filter) and `GET /api/reminders/attention` (`today`, `week`, `overdue`, `all`). Reminders are worked out on every request, never stored. Lead time is 30 days, 60 for documents. Details are structured `meta` fields; a document number or notes never appear.
- [x] `GET /api/reminders/snoozes`, `PUT /api/reminders/snoozes/:reminderId` with `{ days }` (only 1, 3, 7 or 30; snoozing again replaces the earlier snooze) and `DELETE` (`404 SNOOZE_NOT_FOUND` if not snoozed). Only an overdue or upcoming reminder can be snoozed (`409 REMINDER_NOT_SNOOZABLE`); a missing or another user's item is `404 REMINDER_NOT_FOUND`. Snoozes are not recorded in the activity history.
- [x] Ended snoozes and snoozes of deleted items are ignored on reads and removed whenever a snooze is added or removed

## Phase 9: Dashboard
- [x] `GET /api/dashboard`: summary figures (pending bills and amount outstanding, subscriptions per month, document alert count, tasks due today and overdue), up to 5 document expiry alerts with the full count, the 6 newest activity entries, and `hasAnyData`
- [x] `GET /api/dashboard/insights`: spending (this month against last month, by month paid), productivity, finances, and at most 4 recommendations in a fixed order. Recommendations are data (`id`, `tone`, `kind`, `data`); the client writes the wording and chooses where each links.
- [x] `GET /api/dashboard/charts`: spending by month (last 6 months), categories (`paid` and `all` together), bill status (counts, amounts, outstanding), tasks by month (3 months back, 2 ahead). Months are `YYYY-MM`; the windows are fixed, as in the frontend.
- [x] Everything is read-only and worked out from the user's records on each request, in whole paise and the user's time zone. No document number or notes appear. No query fields are accepted.

## Phase 10: Calendar and search
- [x] `GET /api/calendar?from=&to=`: every dated item from the five modules, both dates included, at most 62 days, from 1900 to 2100. Sorted by date, then kind, then creation order. Completed items are included, snoozes and lead times do not apply, documents without an expiry date are left out, and future renewals and recurring bills are not projected. The response has `from`, `to`, `today` (user's time zone) and `events`
- [x] `GET /api/search?q=&type=&sort=&limit=`: `q` is 1 to 100 characters, matched as plain text, ignoring case, against the same fields as the frontend; `sort` is `relevance` (default: title starts with, title contains, other fields; ties by date) or `date` (undated last); `limit` is 1 to 50, and without it every match is returned. The response has `results`, `total` (of the chosen type, before `limit`) and `counts` per kind (ignoring `type`)
- [x] One endpoint serves both: suggestions use `limit=6`, and the client keeps its 2-character rule for them
- [x] Any part of a document number, and the notes, can be searched, but neither is ever returned; results show only `maskedNumber`. The search text is not repeated in the response, because it may be a full number
- [x] Both are read-only, send `Cache-Control: no-store` and record no activity
- [ ] **Search text is in the URL** (`GET`), so a proxy or hosting access log could record a searched document number. Before deployment, keep query strings out of those logs (the backend's own error log already drops them)
- [ ] Numbers of 5 to 7 characters are only lightly masked (a 5-character number hides 1), as in the frontend
- [ ] A client showing a December 2100 month grid must cap `to` at `2100-12-31`
- [ ] Every request reads all of the user's records. Phase 12 limits how many there can be and how often they can be asked for

## Phase 11: Data management
- [x] `POST /api/data/sample`: the frontend's sample set, dated from the user's today, only while the account has no records in the five modules (`409 DATA_NOT_EMPTY`). It adds no activity. New accounts start empty
- [x] `POST /api/data/reset` with `{ password }`: deletes all records, activity and snoozes. The account, login and import marker stay. Failed passwords share the limit used for password changes and account deletion
- [x] `POST /api/data/import`: `{ version: 1, bills, documents, subscriptions, tasks, appointments, activity, snoozes }`. One successful import per account (`409 DATA_ALREADY_IMPORTED`), only while it has no records; at least one record is needed
- [x] An invalid import changes nothing: records follow the form rules, finished bills and tasks need their date, IDs are unique per list, and errors name positions (at most 50 field messages on any route)
- [x] Records get new IDs in their original order; history and snoozes are rewritten to match, replacing any left over. Snoozes are skipped (and counted) if their reminder does not exist, they have ended, or they are more than 31 days ahead; a malformed snooze rejects the import
- [x] Limits: 1 MB body (login is checked before it is read), 1,000 records per list, 200 activity entries, 5,000 snoozes, 10 import attempts per 15 minutes
- [x] The saved display name and theme are not imported. Data management actions are not recorded in the activity history
- [ ] **Imported recurring bills are not linked** (LocalStorage has no link): reopening a paid one leaves next month's bill, and paying it again adds a second copy
- [ ] The frontend fills LocalStorage with sample records on the first visit, so an import may include them; the server cannot tell them apart
- [ ] One invalid saved record blocks the whole import until it is corrected
- [ ] Import is not a migration until Phase 13: a restart erases the data, so the LocalStorage copy must be kept

## Phase 12: Hardening
- [x] **12A:** linting (`npm run lint`) and backend CI
- [x] **12B:** security headers and `Cache-Control: no-store` on every answer (HSTS in production only); unknown fields refused on every route; control characters and time zone offsets refused; long unknown field names cut short in answers; request timeouts, and a shutdown that lets requests in progress finish
- [x] **12C:** rate limits for all requests, login (per address and per email), password confirmations (per user), registration and import; record limits per user (2,000 bills, 1,000 of each other kind), checked inside the creating transaction; optional `limit` and `offset` on the record lists and bill history
- [x] **12D:** JSON request and security log with a server-made request ID; exception messages, emails, IP addresses, tokens, bodies, queries and record IDs are never logged; cross-user tests covering every route; the API guide, with a test that it lists every route

## Phase 13: MongoDB integration
- [ ] Rotate the database password; add the connection string to `backend/.env`
- [ ] Mongoose models, indexes, MongoDB repositories and transactions
- [ ] Encrypt document numbers at rest
- [ ] Keep search working with encrypted numbers: the repository must give the search service the readable number, or part-number search must be redesigned
- [ ] Shared repository tests and live Atlas checks, including health, shutdown and reconnection
- [ ] A unique index on a user's snooze `reminderId` (the memory store gets uniqueness from serialized transactions)
- [ ] Data management under MongoDB: import and reset stay all-or-nothing and safe to retry, large imports fit within transaction limits, and a second import or a record created at the same time cannot slip past the "empty account" and "imported once" checks
- [ ] Atomic compare-and-swap: `expect` becomes one atomic conditional update in the MongoDB repository, and the shared repository contract verifies it, including with a date field as the expected value
- [ ] A real concurrent subscription renewal test using the `nextRenewal` expected value: exactly one request returns 200 and the other returns `409 SUBSCRIPTION_CHANGED`; the date advances exactly one cycle and the history has one `renewed` entry. The test must force the two requests to overlap, and will need a MongoDB setup that supports transactions. Not required before Phase 13.

## Known limitations

**Storage and data**
- All accounts, records and rate limit counts are lost on restart. The server refuses temporary storage in production, so it cannot be deployed yet.
- Document numbers are unencrypted until Phase 13.
- Every request that lists, searches or summarizes reads all of the user's records. Pagination only cuts the answer.
- Record limits and the cross-user tests are proven for memory storage only; Phase 13 must pass them with MongoDB.

**Accounts**
- There is no email verification or password reset.
- Registration reveals whether an email already has an account.
- Someone who knows an email can block its logins for up to 15 minutes by failing repeatedly.

**Deployment**
- Behind a proxy, all users would share the per-address limits until proxy trust is configured.
- Search text, which may be a document number, is part of the address. Keep query strings out of proxy and hosting logs.
- Logs go to the console. Keeping, protecting and deleting them is a deployment task, and they are not a tamper-proof audit trail.
- Requests that Node refuses before they reach the app, such as malformed ones, are not logged.

**Behaviour**
- Imported recurring bills are not linked: reopening a paid one leaves next month's bill, and paying it again adds a second copy.
- Month-end renewal and due dates can drift (31 January, then 28 February, then 28 March).
- Document numbers of 5 to 7 characters are only lightly masked in search.

---

## Not in this plan

File uploads, email or push notifications, real-time updates, password-reset and verification emails, and deployment.

---

## API summary

| Area | Base path |
|---|---|
| Health | `/api/health` |
| Auth and profile | `/api/auth` |
| Bills | `/api/bills` |
| Documents | `/api/documents` |
| Subscriptions | `/api/subscriptions` |
| Tasks | `/api/tasks` |
| Appointments | `/api/appointments` |
| Activity | `/api/activity` |
| Reminders | `/api/reminders` |
| Dashboard | `/api/dashboard` |
| Calendar | `/api/calendar` |
| Search | `/api/search` |
| Data management | `/api/data` |

## Phase status

| Phase | Scope | Status |
|---|---|---|
| 1 | Server foundation | Done, except the Atlas check |
| 2 | Core and temporary storage | Done (temporary storage only) |
| 3 | Authentication and users | Done (temporary storage only) |
| 4 | Bills | Done (temporary storage only) |
| 5 | Documents | Done (temporary storage only) |
| 6 | Subscriptions | Done (temporary storage only) |
| 7 | Tasks and appointments | Done (temporary storage only) |
| 8 | Activity and reminders | Done (temporary storage only) |
| 9 | Dashboard | Done (temporary storage only) |
| 10 | Calendar and search | Done (temporary storage only) |
| 11 | Data management | Done (temporary storage only) |
| 12 | Hardening | Done (temporary storage only) |
| 13 | MongoDB integration | Not started |

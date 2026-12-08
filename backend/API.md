# LifeSync API guide

The HTTP API of the LifeSync backend. For the plan, the architecture and how to run it, see [BACKEND.md](BACKEND.md).

> **Storage is temporary.** All data is lost when the server restarts. Do not use it for real data. The frontend uses this API only in its optional [API mode](../frontend/FRONTEND.md#api-mode-and-accounts): for accounts, and to read the account's data. It does not change records through it yet.

## Basics

- Base address in development: `http://127.0.0.1:5000/api`. The server listens on this computer only.
- Requests with a body send a JSON object with `Content-Type: application/json`.
- Success: `{ "success": true, "data": { ... } }`
- Failure: `{ "success": false, "error": { "code": "...", "message": "...", "fields": { "name": "message" } } }`. `fields` appears only for field errors, at most 50 of them.
- Every route except health, registration and login needs `Authorization: Bearer <token>`.
- A token lasts 1 day. Logging out or changing the password ends every session of the account. There is no refresh token.
- The user is always taken from the token. Another user's record gives exactly the same `404` as a record that does not exist.
- Every answer has an `X-Request-Id` header, made by the server. An ID sent by the client is ignored.

## Input rules

- Unknown body and query fields are refused, also on routes that take no input. Long unknown names are cut short in the answer.
- `id`, `userId`, owner, status and completion fields are set by the server. Import is the exception: its records carry their old IDs and states.
- Text is trimmed. Control characters are refused, except tabs and line breaks. Passwords are never changed.
- Amounts are greater than 0, at most 10,000,000, with at most two decimals.
- Dates are `YYYY-MM-DD`, from 1900 to 2100. Times are `HH:MM` (24 hours).
- "Today" follows the time zone in the user's profile (default `Asia/Kolkata`). A time zone is a name such as `Europe/London`, not an offset.

## Routes

### Health

| Route | Input | Answer |
|---|---|---|
| `GET /api/health` | none; no login | `status`, `storage`, `persistent`, `notice`, `uptime`, `timestamp`. `503 STORAGE_UNAVAILABLE` if storage is not ready |

### Auth and profile

A `user` is `id`, `name`, `email`, `timeZone`, `createdAt`. A `session` is `token`, `expiresAt`, `user`.

| Route | Body | Answer and errors |
|---|---|---|
| `POST /api/auth/register` | `name` (1–60), `email` (up to 254, stored in lower case), `password` (8 characters or more, 72 bytes at most); no login | `201` session. `409 EMAIL_TAKEN` |
| `POST /api/auth/login` | `email`, `password`; no login | session. `401 INVALID_CREDENTIALS`, the same for an unknown email and a wrong password |
| `POST /api/auth/logout` | none | `message`. Ends all sessions |
| `GET /api/auth/me` | none | `user` |
| `PATCH /api/auth/me` | `name` and/or `timeZone` | `user` |
| `PUT /api/auth/password` | `currentPassword`, `newPassword` | `message`. Ends all sessions. `400 INCORRECT_PASSWORD` |
| `DELETE /api/auth/me` | `password` | `message`. Deletes the account and all its data. `400 INCORRECT_PASSWORD` |

### Bills

Fields: `title` (1–80), `category` (`Electricity`, `Mobile`, `Internet`, `Rent`, `Other`), `amount`, `dueDate`, `recurring` (default `false`).
A `bill` also has `id`, `status` (`pending`, `paid`), `paidAt`, `dueState` (`paid`, `overdue`, `soon` within 3 days, `pending`), `createdAt`, `updatedAt`.

| Route | Input | Answer and errors |
|---|---|---|
| `GET /api/bills` | query `status` (`pending` includes overdue, `overdue`, `paid`), `category`, paging | `bills` |
| `POST /api/bills` | the fields above | `201` `bill`. `409 RECORD_LIMIT_REACHED` |
| `GET /api/bills/history` | query `category`, paging | `bills`: paid, latest payment first |
| `GET /api/bills/:id` | none | `bill` |
| `PATCH /api/bills/:id` | at least one field | `bill` |
| `DELETE /api/bills/:id` | none | `deletedBillId` |
| `PATCH /api/bills/:id/pay` | none | `bill`, `nextBill` (for a recurring bill, otherwise `null`). `409 BILL_ALREADY_PAID`, `409 RECORD_LIMIT_REACHED` (nothing is saved) |
| `PATCH /api/bills/:id/reopen` | none | `bill`, `removedBillId` (the untouched next bill, or `null`). `409 BILL_NOT_PAID` |

An unknown ID gives `404 BILL_NOT_FOUND`.

### Documents

Fields: `type` (`Aadhaar`, `PAN`, `Passport`, `Driving Licence`, `Insurance`, `Other`), `holder` (1–60), `number` (1–40), `issueDate`, `expiryDate` (both may be `""`; expiry not before issue), `notes` (up to 500).
A `document` also has `id`, `expiryStatus` (`valid`, `expiring` within 60 days, `expired`, or `null`), `daysUntilExpiry`, `createdAt`, `updatedAt`. **The owner receives the full number.**

| Route | Input | Answer and errors |
|---|---|---|
| `GET /api/documents` | query `type`, paging | `documents`, soonest expiry first |
| `POST /api/documents` | the fields above | `201` `document`. `409 RECORD_LIMIT_REACHED` |
| `GET /api/documents/:id` | none | `document` |
| `PATCH /api/documents/:id` | at least one field | `document` |
| `DELETE /api/documents/:id` | none | `deletedDocumentId` |

An unknown ID gives `404 DOCUMENT_NOT_FOUND`.

### Subscriptions

Fields: `name` (1–60), `cost`, `cycle` (`Monthly`, `Yearly`), `nextRenewal`, `autoRenew` (default `false`; only stored, nothing renews by itself).
A `subscription` also has `id`, `renewalState` (`overdue`, `today`, `soon` within 7 days, `upcoming`), `daysUntilRenewal`, `monthlyCost`, `yearlyCost`, `createdAt`, `updatedAt`.

| Route | Input | Answer and errors |
|---|---|---|
| `GET /api/subscriptions` | query `cycle`, paging | `subscriptions`, soonest renewal first |
| `POST /api/subscriptions` | the fields above | `201` `subscription`. `409 RECORD_LIMIT_REACHED` |
| `GET /api/subscriptions/summary` | none | `summary`: `count`, `monthlyTotal`, `yearlyTotal`, `byCycle`, `renewingSoonDays`, `renewingSoonCount`, `renewingSoon`, `overdueCount` |
| `GET /api/subscriptions/:id` | none | `subscription` |
| `PATCH /api/subscriptions/:id` | at least one field | `subscription` |
| `DELETE /api/subscriptions/:id` | none | `deletedSubscriptionId` |
| `PATCH /api/subscriptions/:id/renew` | none | `subscription`, `previousRenewal`. `409 SUBSCRIPTION_RENEWAL_LIMIT` (past 2100), `409 SUBSCRIPTION_CHANGED` |

An unknown ID gives `404 SUBSCRIPTION_NOT_FOUND`.

### Tasks

Fields: `title` (1–100), `priority` (`High`, `Medium`, `Low`), `deadline`.
A `task` also has `id`, `completed`, `completedAt`, `dueState` (`completed`, `overdue`, `soon` within 2 days, `pending`), `daysUntilDeadline`, `createdAt`, `updatedAt`.

| Route | Input | Answer and errors |
|---|---|---|
| `GET /api/tasks` | query `status` (`pending` includes overdue, `overdue`, `completed`), `priority`, paging | `tasks`, by deadline then priority |
| `POST /api/tasks` | the fields above | `201` `task`. `409 RECORD_LIMIT_REACHED` |
| `GET /api/tasks/:id` | none | `task` |
| `PATCH /api/tasks/:id` | at least one field | `task` |
| `DELETE /api/tasks/:id` | none | `deletedTaskId` |
| `PATCH /api/tasks/:id/complete` | none | `task`. `409 TASK_ALREADY_COMPLETED` |
| `PATCH /api/tasks/:id/reopen` | none | `task`. `409 TASK_NOT_COMPLETED` |

An unknown ID gives `404 TASK_NOT_FOUND`.

### Appointments

Fields: `title` (1–100), `date`, `time`, `location` (up to 100, default `""`).
An `appointment` also has `id`, `completed`, `dueState` (as for tasks, by date only), `daysUntilDate`, `createdAt`, `updatedAt`.

| Route | Input | Answer and errors |
|---|---|---|
| `GET /api/appointments` | query `status` (as for tasks), paging | `appointments`, by date then time |
| `POST /api/appointments` | the fields above | `201` `appointment`. `409 RECORD_LIMIT_REACHED` |
| `GET /api/appointments/:id` | none | `appointment` |
| `PATCH /api/appointments/:id` | at least one field | `appointment` |
| `DELETE /api/appointments/:id` | none | `deletedAppointmentId` |
| `PATCH /api/appointments/:id/complete` | none | `appointment`. `409 APPOINTMENT_ALREADY_COMPLETED` |
| `PATCH /api/appointments/:id/reopen` | none | `appointment`. `409 APPOINTMENT_NOT_COMPLETED` |

An unknown ID gives `404 APPOINTMENT_NOT_FOUND`.

### Activity

The latest 200 changes per user. An entry is `id`, `type`, `action`, `title`, `itemId`, `timestamp`.

| Route | Input | Answer |
|---|---|---|
| `GET /api/activity` | query `type` (`bill`, `document`, `subscription`, `task`, `appointment`) | `activity`, newest first |
| `DELETE /api/activity` | none | `deleted`: how many entries were removed |

### Reminders

Worked out on every request. A reminder is `id` (such as `bill-<record id>`), `kind`, `sourceId`, `title`, `label`, `date`, `completed`, `meta`, `daysUntil`. It never holds a document number or notes. Lead time is 30 days, 60 for documents.

| Route | Input | Answer and errors |
|---|---|---|
| `GET /api/reminders` | query `kind` | `overdue`, `upcoming`, `snoozed`, `completed` (50 most recent), `counts` |
| `GET /api/reminders/attention` | query `kind` | `today`, `week`, `overdue`, `all` |
| `GET /api/reminders/snoozes` | none | `snoozes`: `reminderId`, `snoozedUntil` |
| `PUT /api/reminders/snoozes/:reminderId` | body `days`: 1, 3, 7 or 30 | `snooze`. `404 REMINDER_NOT_FOUND`, `409 REMINDER_NOT_SNOOZABLE` |
| `DELETE /api/reminders/snoozes/:reminderId` | none | `deletedReminderId`. `404 SNOOZE_NOT_FOUND` |

### Dashboard

Read-only. No query fields.

| Route | Answer |
|---|---|
| `GET /api/dashboard` | `summary`, `documentAlerts` (`count` and up to 5 `items`), `recentActivity` (6), `hasAnyData` |
| `GET /api/dashboard/insights` | `spending`, `productivity`, `finances`, `recommendations` (at most 4, as data) |
| `GET /api/dashboard/charts` | `spendingByMonth`, `categories` (`paid`, `all`), `billStatus`, `tasksByMonth` |

### Calendar and search

Both are read-only.

| Route | Input | Answer |
|---|---|---|
| `GET /api/calendar` | query `from`, `to`: both included, at most 62 days | `from`, `to`, `today`, `events` (shaped like reminders) |
| `GET /api/search` | query `q` (1–100), `type`, `sort` (`relevance` by default, or `date`), `limit` (1–50) | `results`, `total`, `counts`. Document numbers appear only masked; notes never |

`q` is part of the address, so keep query strings out of proxy and hosting logs.

### Data management

| Route | Body | Answer and errors |
|---|---|---|
| `POST /api/data/sample` | none | `201` `created`. `409 DATA_NOT_EMPTY` |
| `POST /api/data/reset` | `password` | `deleted`. Keeps the account. `400 INCORRECT_PASSWORD` |
| `POST /api/data/import` | `version` (1), `bills`, `documents`, `subscriptions`, `tasks`, `appointments`, `activity`, `snoozes` | `201` `imported`, `skipped`. `409 DATA_ALREADY_IMPORTED`, `409 DATA_NOT_EMPTY` |

An import succeeds once per account, only while it has no records, and needs at least one record. An invalid import changes nothing.

## Pagination

Optional, on the five record lists and on bill history: `limit` (1–100) and `offset` (0–999,999), applied after filtering and sorting. With either one, the answer adds `pagination`: `limit` (or `null`), `offset`, `total`. Without them, every record is returned.

## Limits

| Rate limit | Value | Counted by |
|---|---|---|
| All requests except health | 300 per minute | IP address |
| Login attempts | 30 per 15 minutes | IP address |
| Failed logins | 10 per 15 minutes | IP address |
| Failed logins for one email | 20 per 15 minutes | email |
| Registration attempts | 10 per hour | IP address |
| Failed password change, account deletion and data reset, together | 5 per 15 minutes | user |
| Import attempts | 10 per 15 minutes | IP address |

A "failed" request is any answered with a status of 400 or more. Over a limit the answer is `429 TOO_MANY_REQUESTS`. `RateLimit`, `RateLimit-Policy` and `Retry-After` describe the limits; the per-email limit sends only `Retry-After`, when it refuses. Counts are lost on restart.

| Size limit | Value |
|---|---|
| Records per user | 2,000 bills; 1,000 each of documents, subscriptions, tasks, appointments (`409 RECORD_LIMIT_REACHED`) |
| Request body | 100 KB; 1 MB for import |
| Import | 1,000 records per list, 200 activity entries, 5,000 snoozes |
| Time to send a request | 10 seconds for headers, 30 seconds in all |

## Errors on any route

| Status and code | Meaning |
|---|---|
| `400 VALIDATION_ERROR` | A field is missing, wrong or unknown |
| `400 INVALID_JSON` | The body is not valid JSON |
| `401 UNAUTHORIZED` | The token is missing, invalid, expired or cancelled |
| `404 NOT_FOUND` | No such route |
| `413 PAYLOAD_TOO_LARGE` | The body is too large |
| `429 TOO_MANY_REQUESTS` | A rate limit was reached |
| `4xx BAD_REQUEST` | Another request the server cannot process |
| `500 INTERNAL_ERROR` | Unexpected failure; no details are sent |

## Headers

- Every answer: `Cache-Control: no-store`, `X-Request-Id`, `X-Content-Type-Options: nosniff`, a content security policy that allows nothing, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`. In production also `Strict-Transport-Security` for one year.
- CORS: only the origins in `CORS_ORIGINS`, without cookies. Browsers may read `RateLimit`, `RateLimit-Policy`, `Retry-After` and `X-Request-Id`.

## Logging

The server writes one JSON object per line to the console.

| Field | Content |
|---|---|
| `time`, `level`, `event` | always present |
| `requestId`, `method`, `status`, `durationMs`, `errorCode` | about the request |
| `route` | the path without its query; record IDs and unknown parts become `:id` |
| `userId` | the internal user ID, when known |
| `limit` | which rate limit refused |
| `errorName`, `stack` | the kind of an unexpected error and positions in the code (in development; always for a crash) |
| `detail` | the server's own messages when starting and stopping |

Events: `request` (every request except successful health checks), `request_aborted`, `registered`, `login_succeeded`, `login_failed` (every refused login), `logged_out`, `token_rejected` (every `401 UNAUTHORIZED`), `rate_limited`, `password_changed`, `password_confirmation_failed`, `account_deleted`, `sample_loaded`, `data_reset`, `data_imported`, `record_limit_reached`, `unexpected_error`, `rate_limit_warning`; and for the server itself `temporary_storage`, `temporary_jwt_secret`, `listening`, `shutting_down`, `configuration_error`, `start_failed`, `shutdown_failed`, `uncaught_exception`, `unhandled_rejection`.

**Never logged:** exception messages, passwords, tokens, headers, bodies, query strings, email addresses, IP addresses, names, titles, document numbers, notes, search text or record IDs.

These are operational logs, not a tamper-proof audit trail. Setting the `DEBUG` environment variable turns on the libraries' own output, which these rules do not cover; leave it unset.

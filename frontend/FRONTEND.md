# LifeSync Frontend: Developer Guide

**Stack:** React 18 + Vite 8, JavaScript, plain CSS, React Router 7, Lucide React, Hooks + Context API.
**Data:** browser LocalStorage. By default the app makes no API calls. [API mode](#api-mode-and-accounts) adds accounts from the [backend](../backend/BACKEND.md) and shows the account's data. Bills, documents, subscriptions, tasks, appointments, reminder snoozes and the activity history can be changed there. You can also change your name; Reset demo data is local mode only.

For a feature overview, see the [project README](../README.md).

- [Setup and scripts](#setup-and-scripts)
- [Folder structure](#folder-structure)
- [Architecture](#architecture)
- [Routing](#routing)
- [Context API](#context-api)
- [LocalStorage](#localstorage)
- [API mode and accounts](#api-mode-and-accounts)
- [Dates, forms and reminders](#dates-forms-and-reminders)
- [Themes and styling](#themes-and-styling)
- [Accessibility](#accessibility)
- [Testing](#testing)
- [Linting, build and CI](#linting-build-and-ci)
- [Phase history and status](#phase-history-and-status)

---

## Setup and scripts

Requires Node.js 20.19 or later within 20.x, 22.12 or later within 22.x, or 24 and newer. The repository's `.nvmrc` selects Node 24.

```bash
cd frontend
npm ci
npm run dev
```

| Command | Runs | Purpose |
|---|---|---|
| `npm run dev` | `vite` | Development server (usually http://localhost:5173) |
| `npm run build` | `vite build` | Production build in `dist/` |
| `npm run preview` | `vite preview` | Serve `dist/`; build first (usually http://localhost:4173) |
| `npm test` | `vitest run` | All tests, once |
| `npm run test:watch` | `vitest` | Tests in watch mode |
| `npm run lint` | `eslint .` | Lint the project |
| `npm run lint:fix` | `eslint . --fix` | Lint and apply automatic fixes |

---

## Folder structure

```
frontend/
├── index.html              page shell; applies the saved theme before the first paint
├── package.json
├── vite.config.js          Vite and Vitest settings
├── eslint.config.js
└── src/
    ├── main.jsx            entry point: providers and global styles
    ├── App.jsx             route table
    ├── context/            AppContext, AccountData (API mode), ConfirmContext, ToastContext
    ├── api/                client for the backend
    ├── auth/               API mode: session, auth context, route guard, form rules
    ├── data/               data-source switch (local or api), account data loader
    ├── pages/              Dashboard, Bills, Documents, Subscriptions, Tasks,
    │                       Reminders, CalendarPage, Activity, Search, NotFound,
    │                       Login, Register
    ├── components/
    │   ├── layout/         AppLayout, Sidebar, Topbar, QuickAdd
    │   ├── common/         Modal, ItemForm, Tabs, PageHeader, EmptyState, StatCard,
    │   │                   StatusBadge, ErrorBoundary, SaveWarning
    │   ├── auth/           sign-in layout and form, session screens, read-only notice
    │   ├── dashboard/      NeedsAttention
    │   ├── insights/       SmartInsights (spending, productivity, recommendations)
    │   └── charts/         SVG area, bar and donut charts, chart data functions
    ├── hooks/              storage, theme, dates, focus, accessibility, read-only and UI hooks
    ├── utils/              logic without UI: dates, reminders, search, insights,
    │                       validation, form fields, storage checks and more
    ├── styles/             index, components, charts, insights, feedback, auth (CSS)
    └── test/               shared test setup, fixtures and helpers
```

Test files (`*.test.js` and `*.test.jsx`) sit next to the code they cover.

---

## Architecture

`main.jsx` wraps the app in this order:

```
StrictMode
└── ErrorBoundary          last line of defence: full-screen error message
    └── BrowserRouter      routing
        └── AuthRoot       API mode: sign-in first (passes straight through in local mode)
            └── AppProvider    all app data and actions
                └── ConfirmProvider    "Are you sure?" dialogs
                    └── ToastProvider  messages with Undo
                        └── App        route table
```

How data flows in local mode (for API mode, see [API mode and accounts](#api-mode-and-accounts)):

1. Pages read data and call actions through `useApp()`.
2. `AppContext` updates its state and records most changes in the activity log.
3. `useLocalStorage` saves each changed value to the browser.
4. Reminders, search results, insights and charts are **calculated** from that data by functions in `utils/` and `components/charts/chartUtils.js`. They are not stored.

`AppLayout` renders the sidebar, top bar, save warning, current page and Quick Add dialog. A second `ErrorBoundary` around the page lets the menu keep working if one page crashes; moving to another page clears the error.

---

## Routing

Declared in `App.jsx` (the sign-in pages of API mode are handled by `AuthRoot`). Every page is a child of the `AppLayout` route and appears in its `<Outlet />`.

| Path | Page |
|---|---|
| `/` | Dashboard |
| `/bills` | Bills & Payments |
| `/documents` | Documents |
| `/subscriptions` | Subscriptions |
| `/tasks` | Tasks & Appointments |
| `/reminders` | Reminders |
| `/calendar` | Calendar |
| `/activity` | Activity History |
| `/search?q=...` | Search results |
| `*` | Page not found |

- Import routing APIs from `react-router-dom`.
- **Links to one item** use `?focus=<id>`, for example `/bills?focus=<id>`. Appointments add `&tab=appointments`. The `useFocusItem` hook reveals, scrolls to and highlights the item, then removes those parameters. The item's element needs a `data-item-id` attribute.
- `useRouteAccessibility` sets the browser tab title and moves focus to the page heading after navigation. Add new routes to its title list.
- A new menu entry goes in the `sections` list in `Sidebar.jsx`.

---

## Context API

| Context | Hook | Provides |
|---|---|---|
| `AppContext` | `useApp()` | Data, and the actions that change it |
| `ConfirmContext` | `useConfirm()` | `await confirm({ title, message })` returns `true` or `false` |
| `ToastContext` | `useToast()` | A short message with an optional Undo action |
| `AuthContext` | `useAuth()` | API mode: `status`, `user`, `login`, `register`, `logout` |

Each hook throws an error when used outside its provider, except `useAuth()`, which returns `null` in local mode.

`useApp()` exposes:

| Area | Data | Actions |
|---|---|---|
| User | `userName` | `setUserName` |
| Bills | `bills` | `addBill`, `updateBill`, `deleteBill`, `markBillPaid`, `reopenBill` |
| Documents | `documents` | `addDocument`, `updateDocument`, `deleteDocument` |
| Subscriptions | `subscriptions` | `addSubscription`, `updateSubscription`, `deleteSubscription`, `renewSubscription`, `undoRenewal` |
| Tasks | `tasks` | `addTask`, `updateTask`, `deleteTask`, `toggleTask` |
| Appointments | `appointments` | `addAppointment`, `updateAppointment`, `deleteAppointment`, `toggleAppointment` |
| Activity | `activity` | `clearActivity` |
| Reminders | `snoozes` | `snoozeReminder`, `unsnoozeReminder` |
| Reset | | `resetAllData` |

In API mode `useApp()` has the same names, but `AccountData` supplies them: the data comes from the account, `userName` is the account name (`Friend` only before it is known), and every action of the seven writable modules sends its change. Only `setUserName` and `resetAllData` do nothing, because the name is changed through `AuthContext.updateName` (the sidebar's Edit name) and server data is never reset.

Behaviour worth knowing (local mode):

- Paying a recurring bill creates next month's bill. Reopening it removes that copy only if it is unchanged.
- The activity log keeps the newest 200 entries.
- Snoozes that have ended, or whose item was deleted, are removed automatically.
- `userName` defaults to `Friend`. In LocalStorage mode there is still no screen for changing it.

---

## LocalStorage

This is the data of local mode. In API mode only `lifesync-theme` is read or written, apart from the error screen's reset described below.

The bills, documents, subscriptions, tasks, appointments and activity keys each hold a **list** of records with the fields shown.

| Key | Contents |
|---|---|
| `lifesync_user` | Name used in the Dashboard greeting |
| `lifesync_bills` | `{ id, title, category, amount, dueDate, recurring, status, paidAt }` |
| `lifesync_documents` | `{ id, type, holder, number, issueDate, expiryDate, notes }` |
| `lifesync_subscriptions` | `{ id, name, cost, cycle, nextRenewal, autoRenew }` |
| `lifesync_tasks` | `{ id, title, priority, deadline, completed, completedAt }` |
| `lifesync_appointments` | `{ id, title, date, time, location, completed }` |
| `lifesync_activity` | `{ id, type, action, title, itemId, timestamp }` |
| `lifesync_snoozes` | `{ "<kind>-<id>": "YYYY-MM-DD" }` |
| `lifesync-theme` | `light` or `dark` (note the hyphen) |
| `<key>_unreadable_backup` | Copy of a saved value that could not be read |

The data keys are stored as JSON, the theme as plain text and a backup as the original text, all **without encryption**.

`useLocalStorage(key, initialValue, isValid)` returns `[value, setValue, getValue]`:

- When nothing is saved yet, the initial value is used and saved (sample data for the item lists).
- Unreadable or wrongly shaped data is replaced by the initial value, after a backup copy is attempted.
- `getValue()` returns the newest value, even before React re-renders.
- Changes saved by another tab are picked up through the browser's `storage` event.
- If saving fails (storage full or blocked), the app keeps working in memory and `SaveWarning` tells the user.

Two ways to restore sample data:

- **Reset demo data** (sidebar, local mode only) replaces bills, documents, subscriptions, tasks and appointments, and clears activity and snoozes. The name and theme stay.
- **The error screen's reset**, after confirmation, deletes every key starting with `lifesync_` and reloads. The theme stays.

When changing a saved data shape, keep existing users' data readable. There is no migration system.

---

## API mode and accounts

`VITE_DATA_SOURCE`, set in the shell when Vite starts or builds, chooses the mode. Only `api` selects API mode; anything else means local mode, which has no sign-in, sends no requests and does not use `sessionStorage`. The [README](../README.md#api-mode-sign-in) shows how to run it.

| Part | Role |
|---|---|
| `api/client.js` | Requests to `/api`; failures become `ApiError`. `onUnauthorized` reports a refused token |
| `data/dataSource.js` | Resolves the mode and creates the client |
| `auth/session.js` | Keeps `{ token, expiresAt }` in `sessionStorage` under `lifesync_session` (in memory if blocked) |
| `auth/AuthContext.jsx` | Restore, register, sign in, sign out and rechecks |
| `auth/AuthRoot.jsx` | Decides between loading, sign-in pages and the app |
| `auth/validation.js` | Form rules matching the backend, and error wording |
| `data/loadAccountData.js` | Reads the account's seven lists, checks them and copies the fields the pages use |
| `context/AccountData.jsx` | Loads, keeps in memory and refreshes that data for `useApp()` |
| `hooks/useReadOnly.js` | Disables the controls of modules that cannot be changed, and all of them while data is stale |
| `data/writableModules.js` | The modules that can be changed (now: bills, documents, subscriptions, tasks, appointments, snoozes and activity) |
| `data/writes.js`, `context/AccountWrites.js` | Outcomes and messages of a save, and the shared write functions |
| `data/billActions.js`, `hooks/useBillActions.js` | The bill requests, and what the user is told about them |
| `data/documentActions.js` | The document requests |
| `data/subscriptionActions.js`, `hooks/useSubscriptionActions.js` | The subscription requests, and what the user is told about them |
| `data/taskActions.js`, `data/appointmentActions.js`, `hooks/useTaskActions.js` | The task and appointment requests, and what the user is told about them (one hook for both) |
| `data/reminderActions.js`, `data/activityActions.js`, `hooks/useReminderActions.js` | The snooze, unsnooze and Clear history requests, and what the user is told about them |
| `data/timeZone.js` | The step that saves the browser's time zone before a payment, a task's completion or a snooze |
| `hooks/useSaving.js` | Holds the controls of an item while its change is on its way |

**Routes in API mode:** while signed out, every address leads to `/login` (or `/register`), and the requested page opens after sign-in. While signed in, those two addresses lead to the Dashboard. After a deliberate sign-out the last page is not remembered.

**Session rules:**

- A saved token is verified with `GET /api/auth/me` before the app starts. If the server cannot be reached, the token is kept and Retry and Sign out are offered.
- The token is checked again when the tab becomes visible and when it should have expired. Only a refusal from the server signs you out; a failed recheck changes nothing.
- Sign-out asks for confirmation and ends all sessions of the account. If the server does not confirm it, the tab is signed out anyway and a warning says the session may still be active.

**Account data:**

- Once signed in, `GET` requests load bills, documents, subscriptions, tasks, appointments, activity and snoozes. Nothing is shown until all seven have arrived. If one fails or cannot be read, an error screen offers Retry, which never waits, and Sign out.
- The data is kept in memory only. Dashboard figures, reminders, calendar and search are calculated in the browser, as in local mode.
- **Refresh:** when the tab becomes visible, all seven lists are loaded again if the last load or refresh finished at least 60 seconds earlier. This also applies after a failed refresh. Only one refresh runs at a time. Success replaces the data without a loading screen; failure keeps the earlier data without a message. A refused token signs you out. A tab that stays visible is not refreshed.
- Signing out or changing account cancels requests and discards the data.

**Saving:**

- A change is sent once and never retried. All seven lists are then loaded again. If that load fails, a banner says whether the change was saved, offers Retry and locks changes until a load succeeds.
- While a bill, document, subscription, task, appointment or reminder is being saved, its controls wait (Clear history waits for itself), so two changes to it cannot overlap. Different items can be saved at the same time. A form stays open until the server accepts it, and shows the server's field errors. Quick Add cannot switch type until its save has finished.
- An edit sends only the fields that differ from the item as the form opened.
- No answer, or a server fault, means the change may or may not have been saved, and the message says so. Adding again after that can create a duplicate.
- **Unconfirmed edits (Phase E6):** after a "may or may not have been saved" message, the fields that edit sent are remembered for that item and sent again by its next edit, even if they match what the form opened with, so changing a field back and saving reaches the server. The memory is cleared when an edit of that item is confirmed, and on sign-out or when the account changes. A refused edit does not clear or create it. It lives in `AccountData` (`edit()`, `fieldsToSend` in `data/writes.js`) and covers bills, documents, subscriptions, tasks and appointments.
- **Document numbers** are sent only in request bodies. They are not put in browser storage, addresses or the app's messages.
- **Paying** first saves the browser's time zone to the account (`PATCH /api/auth/me`), so the server dates the payment as this computer would. The last device to pay sets that zone. If this step fails, the payment is not sent, with one exception below.
- **Unsupported time zone:** if the server refuses the zone name (`VALIDATION_ERROR`), the payment is still sent, without a warning. The account keeps its earlier zone (`Asia/Kolkata` for a new account) and the server dates the payment in it, so the date can differ from this computer's by a day. The same applies, without the zone step, if the browser reports no zone.
- **Zone saved, payment not made:** the two are separate requests. If the payment then fails, is refused or is never sent (for example because sign-out began), the new zone stays on the account. It is not put back.
- **Undo** after paying reopens the bill. The server removes next month's bill only if it created it for that payment and it is unpaid and unchanged. Deleting has no Undo.
- **Renewing** is one click. The server adds one billing cycle to the date it holds, however overdue, and creates no bill. Auto-renew is only a stored setting: nothing renews by itself.
- **Renewing twice:** each renewal adds a cycle. After a "may or may not have been saved" message, check the date before renewing again. Renewing the same item in two tabs or devices adds two cycles.
- **Undo** after renewing puts back the date the server had before. It is refused, with a message, if the loaded date is no longer the renewed one, if the subscription is gone, or while another change to it is being saved. The server cannot make this check, so a change made elsewhere that has not been loaded yet is overwritten. The history keeps "renewed" and adds "updated".
- **Tasks and appointments:** "Mark as done" always sends *complete* and "Mark as pending" always sends *reopen*, according to what the control showed, so newer data can never turn one into the other. Doing it twice is safe: the server answers 409, and the message says "Nothing changed. It was already marked as done." (or "already pending"). Completing a **task** first saves the browser's time zone to the account, as paying does, because the server dates the completion (`completedAt`) in that zone and the charts and insights use that date. If this step fails, the task is not completed; an unsupported zone name is skipped as for payments. Appointments have no completion date and need no zone step. Appointment times are plain `HH:MM` with no time zone, and an appointment is overdue by its date only.
- **Snoozing** (1 day, 3 days, 1 week or 1 month, from Reminders or Needs attention) first saves the browser's time zone, like paying, because the server counts the days in the account's zone; if that step fails the snooze is not sent, and an unsupported zone name is tolerated as for payments. A snooze and an unsnooze of one reminder share a key, so they can never be on their way together. The server accepts only an overdue or upcoming reminder: a finished or far-off one is refused (`REMINDER_NOT_SNOOZABLE`), a missing one is `REMINDER_NOT_FOUND`, and both messages reload the data. Snoozing again replaces the earlier snooze.
- **Unsnoozing** a reminder that is not snoozed (`SNOOZE_NOT_FOUND`) says "Nothing changed" and reloads. **Undo** after a snooze unsnoozes; it is left out when the data could not be loaded again and is refused, with a message, while that reminder is being saved.
- **Clear history** keeps the confirmation question and has no Undo. The message shows how many entries were removed only when the server says so. Entries the server records while it clears are kept, because the server does both in order; the reload shows them.
- **Undo** after "Mark done" on Reminders or the Dashboard reopens the item, and is left out when the data could not be loaded again. It is refused, with a message, while another change to that item is being saved (it can be reopened from the Completed filter). The Tasks page has no Undo. The history keeps both "completed" and "reopened", and completing a task again dates it afresh.
- **Focus:** when a deleted, completed or reopened row leaves the list on the Tasks page, the keyboard focus moves to the page heading.
- **Request limit:** a save sends the change and then loads all seven lists again (8 requests, 9 when a task is completed), against the server's 300 requests a minute. Completing about 30 tasks within a minute can reach it; changes then lock until Retry works.
- **Signing out:** once it begins, no new save is sent, and a payment or task completion still at the time zone step is not sent. Requests already on their way are cancelled when sign-out finishes, but one the server has received can still take effect.

**What differs inside the app:** a notice naming what can be changed, disabled controls for everything else, the account name in the greeting, the account name with Edit name and Sign out in the sidebar, and no Reset demo data button. The error screen's reset works as in local mode, with an added explanation that it deletes this browser's data and not the account's.

**Changing your name (Phase E6):** Edit name in the sidebar opens a form that sends `PATCH /api/auth/me` with the trimmed name. It stays open until the server answers, shows the server's field errors, and says the name may or may not have been saved after no answer or a server fault. On success the sidebar and the Dashboard greeting show the name the server returns. It is API mode only and never touches browser storage. **Reset demo data** is not offered, and nothing resets or deletes server data.

**Quick Add** for an appointment opens `/tasks?tab=appointments`, which shows the Appointments tab (the parameter is then removed; Tasks stays the default, and `?focus` links are unchanged).

**Limits:** dates are compared with this computer's date, which can differ from the account's time zone until a payment, a task completion or a snooze has saved this computer's zone. The one-time import of browser-saved data to the account is not implemented; saved browser data is neither shown nor changed in API mode. The backend's storage is temporary, there is no password reset or account settings screen, and a real deployment would need HTTPS and a reverse proxy for `/api`. The route guard only controls what is shown; the backend enforces access.

---

## Dates, forms and reminders

- Calendar dates are `"YYYY-MM-DD"` strings. Use the helpers in `utils/helpers.js`; passing such a string to `new Date()` treats it as UTC and can show the wrong day.
- `useToday` refreshes the Dashboard, the Documents, Subscriptions and Tasks pages and the top bar's overdue reminder count at midnight and when the tab becomes visible. Add it to any other view that must update while left open.
- Forms use `ItemForm` with field definitions from `utils/fields.js`. Supported types: text, number, date, time, select, textarea and checkbox.
- Validation (`utils/validation.js`) limits amounts to ₹1 crore with up to 2 decimal places, and dates to the years 1900 to 2100.
- Reminders come from `utils/reminders.js`. "Upcoming" starts 30 days ahead, or 60 days for documents. The Reminders page lists the 50 most recent completed ones.

---

## Themes and styling

- Colours, spacing, radius and shadows are CSS custom properties in `styles/index.css`. Light values are on `:root`; dark values are on `:root[data-theme='dark']`.
- The Topbar button toggles the theme through `useTheme`, which saves it under `lifesync-theme`.
- A script in `index.html` applies the saved theme before the page paints. The default is light; the operating system's theme setting is not used.
- Layout breakpoints are in the stylesheets as `max-width` media queries (1100, 1024, 860, 640 and 560 px).
- Animations respect the "reduce motion" setting.

---

## Accessibility

- "Skip to content" link, page titles and heading focus on navigation
- Dialogs trap focus, close with Escape, return focus and warn about unsaved changes
- Tabs and search suggestions work with the keyboard
- Form errors are linked to their fields
- ESLint checks JSX with `eslint-plugin-jsx-a11y`

---

## Testing

Vitest 4 with Testing Library. The suite has **34 test files and 813 tests**.

```bash
npm test
npm run test:watch
npm test -- src/utils/helpers.test.js
```

The last command runs a single file.

**Configuration** (`vite.config.js`):

- Tests run in Node by default.
- Component and page tests opt in to a browser-like DOM with `// @vitest-environment jsdom` on the first line.
- Test files are found at `src/**/*.test.{js,jsx}`.

**Shared helpers** (`src/test/`):

| File | Purpose |
|---|---|
| `setup.js` | For jsdom tests: DOM matchers, cleanup, empty LocalStorage and sessionStorage after each test, and missing browser features |
| `fixtures.js` | Fixed sample data; its "today" is 24 November 2026 |
| `render.jsx` | `renderApp(route)` renders the whole app with fixed data in a `MemoryRouter`; `freezeToday()` fixes the date |
| `timezone.js` | Run code in different time zones and set a fake "now" |
| `apiFixtures.js` | Stand-in backend answers for the tests of API mode |

Tests use their own storage and never touch the data in your browser.

**Dates in tests:** set the fake clock **before** building anything that depends on today, inside `beforeEach` or the test itself. Code at the top of a `describe` block runs before the clock is faked and sees the real date.

---

## Linting, build and CI

**ESLint** (`eslint.config.js`) uses the recommended rules for JavaScript, React, React Hooks and JSX accessibility. Unused variables are errors unless prefixed with `_`; `console.log` is a warning. PropTypes checks are off. No code formatter is configured; `.editorconfig` and `.gitattributes` in the repository root keep basic formatting and line endings consistent.

**Build:** `npm run build` writes static files to `dist/`, which Git ignores. Vite 8's default browser targets apply (Chrome 111, Edge 111, Firefox 114, Safari 16.4). The router uses normal paths, so a web host must serve `index.html` for every page address.

**CI** (`.github/workflows/ci.yml`) runs on pull requests and pushes to `main`, on Ubuntu 24.04 with the Node version from `.nvmrc`:

```
npm ci  →  npm run lint  →  npm test  →  npm run build
```

It has read-only repository access and does not deploy.

---

## Phase history and status

**Original rule:** one phase at a time, each ending with a working, testable app. The plan paired frontend phase N with backend phase N ([backend plan](../backend/BACKEND.md)). Frontend phases 1 to 9 were completed first, using LocalStorage; the backend was built afterwards.

The checklists below summarise each phase. Some wording has been corrected to match the code, and notes mark later changes.

### Phase 1: Foundation
**Goal:** a navigable app shell.
- [x] Scaffold Vite + React, install `react-router-dom` and `lucide-react`
- [x] CSS design tokens (colors, spacing, radius, shadows), base reset
- [x] `AppLayout`: sidebar, topbar, `<Outlet/>`
- [x] Routes for all pages with placeholder content
- [x] Responsive sidebar (hamburger drawer on mobile)
- [x] `useLocalStorage` hook
- [x] `AppContext` skeleton and `helpers.js` (date and currency helpers, id generator)

**Done when:** every sidebar link opens a page, and the layout works at desktop, tablet and mobile widths.

### Phase 2: Shared UI components
**Goal:** reusable building blocks, so later phases go fast.
- [x] `Modal`, `PageHeader`, `EmptyState`, `StatCard`
- [x] `StatusBadge` (overdue, due soon, paid, pending, expired, valid and more)
- [x] `ItemForm` driven by a field-config array (see the current field types above)
- [x] Form validation (required fields, valid dates)

**Done when:** a demo modal with a form opens, validates and returns values.

### Phase 3: Bills & Payments
**Goal:** the first full module.
- [x] Bills context state and CRUD actions
- [x] Bills page: list, add, edit and delete modals
- [x] Categories: electricity, mobile, internet, rent, other
- [x] Mark paid, which moves the bill into payment history
- [x] Monthly recurring bills: marking paid creates next month's bill
- [x] Filters by status (Upcoming and Payment history tabs) and category
- [x] Seed sample data on first load

**Done when:** bills persist after refresh and the recurring flow works.

### Phase 4: Documents Manager
- [x] Documents state and CRUD
- [x] Types: Aadhaar, PAN, Passport, Driving Licence, Insurance, Other
- [x] Fields: holder, number, issue date, expiry date, notes
- [x] Expiry status: valid, expiring within 60 days, expired
- [x] Card grid layout and expiry alert banner

### Phase 5: Subscriptions
- [x] Subscriptions state and CRUD
- [x] Fields: name, cost, monthly or yearly cycle, next renewal date, auto-renew toggle
- [x] Totals: monthly spend, yearly spend, normalized per-month cost
- [x] Renewal-soon indicator

### Phase 6: Tasks & Appointments
- [x] Tasks: title, priority, deadline, complete toggle
- [x] Appointments: title, date, time, location
- [x] Tabs for Tasks and Appointments, with pending counts
- [x] Sorting by date (then priority for tasks); filters by status and task priority

### Phase 7: Dashboard, Reminders, Activity
**Goal:** connect all modules.
- [x] Activity log of additions, edits, deletions, payments, completions and renewals
- [x] Activity page with type filter and clear history
- [x] Reminders derived from bills, documents, subscriptions, tasks and appointments
- [x] Reminders tabs (Overdue, Upcoming, Snoozed, Completed) with snooze options
- [x] Dashboard: stat cards, expiry alerts, recent activity
- [x] Upcoming payments, today's tasks and a unified 30-day timeline *(later replaced by the "Needs attention" panel)*

### Phase 8: Calendar, Search, Quick Add
- [x] Calendar month and week views, colored event dots by type
- [x] Day click shows that day's events
- [x] Global search in the topbar and a Search results page with type filter
- [x] Quick Add modal in the topbar (choose a type, then a short form)
- [x] Smart priority indicators used consistently across the app

### Phase 9: Polish & hardening
- [x] Full responsive pass (desktop, tablet, mobile)
- [x] Empty, loading and error states
- [x] Accessibility (labels, focus, keyboard-closable modals)
- [x] Beginner-friendly code comments on key logic
- [x] "Reset demo data" option, README

### After Phase 9
- [x] Redesigned interface with light and dark themes
- [x] Dashboard charts, smart insights, "Needs attention" panel and tabbed analytics
- [x] Further accessibility, validation, error handling and search improvements
- [x] Data safety: input limits, cross-tab sync and save-failure notice
- [x] Tests and ESLint
- [x] Upgrades to Vite 8, Vitest 4 and React Router 7
- [x] Line-ending and editor settings, and GitHub Actions CI

### Phase 10: Backend integration (done, apart from the optional import)
- [x] `src/api/` client (fetch wrapper with auth token), development proxy and data-source switch
- [x] Login and Register pages, protected routes, auth context
- [x] API mode reads the account's data, read-only, with loading, error and refresh handling
- [x] Add, change and delete through the API, one module at a time
  - [x] Bills: add, edit, delete, pay and reopen
  - [x] Documents: add, edit and delete
  - [x] Subscriptions: add, edit, delete, renew, undo and auto-renew
  - [x] Tasks and appointments: add, edit, delete, complete and reopen
  - [x] Reminder snooze and unsnooze, and Clear history
  - [x] Phase E6: account name editing, unconfirmed-edit fix, Quick Add appointments, final verification
- [ ] Optional, deferred: one-time import of existing localStorage data to the server

---

## Phase / module status

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation | Done |
| 2 | Shared UI | Done |
| 3 | Bills | Done |
| 4 | Documents | Done |
| 5 | Subscriptions | Done |
| 6 | Tasks & Appointments | Done |
| 7 | Dashboard, Reminders, Activity | Done |
| 8 | Calendar, Search, Quick Add | Done |
| 9 | Polish | Done |
| After 9 | Redesign, insights, safety, quality tooling | Done |
| 10 | Backend integration | Done, apart from the optional import of browser-saved data (deferred): accounts, account data, all seven writable modules and name editing |

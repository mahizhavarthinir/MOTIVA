# MOTIVA – Backend Production Readiness & Security Audit Report

**Audit Date:** December 13, 2026  
**Target Platform:** Render (Web Service)  
**Current Architecture:** Node.js + Express.js + EJS + SQLite (`better-sqlite3`) + Custom SQLite Session Store (`src/config/sessionStore.js`)

---

## 1. Executive Summary & Test Results

All automated backend, integration, security, and production-readiness suites were executed locally after final edits via `npm test`:

- **Total Suites:** 2 (`tests/motiva.test.js`, `tests/production-audit.test.js`)
- **Total Tests Executed:** **27**
- **Passed:** **27**
- **Failed:** **0**
- **Skipped:** **0**

Live `npm start` verification confirmed:
- Express binds to `0.0.0.0:${PORT || 3000}` cleanly.
- `GET /health` returns HTTP `200` with live SQLite & session DB probe JSON.
- Note: Browser UI tests via Chrome DevTools were not executed in this audit (backend/HTTP verification only; see `FINAL_SUBMISSION_CHECKLIST.md` for manual browser steps).

---

## 2. Database Findings (`src/config/database.js`, `src/config/sessionStore.js`)

- **Initialization & Schema**: Verified all 6 domain tables (`users`, `tasks`, `reminders`, `goals`, `favorite_quotes`, `activity_logs`) and `sessions` table initialize automatically on startup with `CREATE TABLE IF NOT EXISTS`.
- **Foreign Keys & Cascading**: `PRAGMA foreign_keys = ON` is active. `PRAGMA foreign_key_check` returned `[]`. Automated test **A9** verified deleting a user cascades `tasks`, `reminders`, `goals`, `favorite_quotes`, and `activity_logs` cleanly; deleting a task cascades `reminders` and sets `activity_logs.task_id = NULL`.
- **Persistence Across Restarts**: Automated test **A5** simulated full DB + session store shutdown and restart against disk SQLite files and verified users, tasks, reminders, and active session cookies persisted seamlessly.
- **Problems Found & Fixed**:
  1. **Missing `busy_timeout` & WAL sync tuning**: Added `PRAGMA busy_timeout = 5000` and `PRAGMA synchronous = NORMAL` to both `database.js` and `sessionStore.js` to prevent transient `SQLITE_BUSY` errors when `node-cron` and HTTP writes overlap.
  2. **Missing query indexes**: Added `idx_tasks_user_completed` on `tasks(user_id, completed_at)` (analytics/history queries) and `idx_reminders_cron` on `reminders(status, scheduled_at, snoozed_until)` (background cron sweeps).

---

## 3. Authentication Findings (`src/controllers/authController.js`, `src/middleware/authMiddleware.js`)

- **Password Hashing**: Verified `bcryptjs` with 12 salt rounds; plain-text passwords are never stored or returned (`password_hash` excluded from `sessionContextMiddleware` and responses, verified in **A5**).
- **Validation & Duplicate Handling**: Weak/mismatched passwords return HTTP `400`, wrong credentials return HTTP `401`, and duplicate emails return HTTP `409`.
- **Session Lifecycle & Expiration**:
  - `req.session.regenerate(...)` runs on registration and login to prevent session fixation.
  - `POST /logout` destroys the server session row and clears `motiva.sid`.
  - Unauthenticated requests to `/dashboard`, `/tasks`, etc. redirect (`302`) to `/login`; `/api/*` endpoints return `401` JSON.
  - Custom `SqliteSessionStore` enforces `WHERE sid = ? AND expired > ?` and cleans up expired sessions on a 15-minute `unref()` interval.
- **Problem Found & Fixed**:
  - `SqliteSessionStore._getExpiredTimestamp` previously ignored `sess.cookie.expires` when set directly. Updated it to honor explicit `cookie.expires` dates first, verified in test **A8**.

---

## 4. Security Findings

- **Per-User Data Isolation**: Every task, reminder, goal, and favorite quote query scopes by `user_id = req.user.id`. Automated test **13** confirmed User B receives HTTP `404` when attempting to read, edit, delete, or snooze User A's records.
- **SQL Injection & Search Escaping**: All SQL queries use `better-sqlite3` parameterized placeholders (`?`). Automated test **A6** verified `' OR '1'='1` and `'; DROP TABLE tasks; --` payloads cannot alter queries. Additionally fixed `LIKE` wildcard (`%`, `_`, `\`) escaping in `taskController.js` (`ESCAPE '\'`).
- **CSRF Protection**: Timing-safe CSRF token validation (`crypto.timingSafeEqual`) is enforced on all `POST`/`PUT`/`PATCH`/`DELETE` routes (test **4** verifies HTTP `403` when missing).
- **Helmet, Cookies & Payload Limits**:
  - Helmet sets `X-Content-Type-Options: nosniff`, `Content-Security-Policy`, and removes `X-Powered-By` (test **A2**).
  - Session cookies use `httpOnly: true`, `sameSite: 'lax'`, and `secure: true` when `NODE_ENV=production` (with `app.set('trust proxy', 1)` for Render TLS termination).
- **Problems Found & Fixed**:
  1. **Production `SESSION_SECRET` fallback**: Previously `src/app.js` fell back to a hardcoded development secret even if `NODE_ENV=production`. Now `createApp()` throws a fatal startup error if `NODE_ENV=production` and `SESSION_SECRET` is missing, `< 32` characters, or a placeholder value (verified in **A3**).
  2. **Open-redirect hardening**: Replaced raw `req.get('referer')` prefix checks with a same-origin URL validator `getSafeRedirectPath(req, fallback)` in `authMiddleware.js`, `taskController.js`, and `motivationController.js`.
  3. **Body parser limits**: Added `limit: '100kb'` to `express.json` and `express.urlencoded`.

---

## 5. Task, Motivation & Reminder Findings

- **Task CRUD & Filtering**: Tested create, read, edit, status change, priority change, due date update, overdue task completion, title/description search, category/priority/status/due filters, and sorting (`newest`, `oldest`, `highest_priority`, `nearest_deadline`).
- **Motivation & Two-Minute Starter**: Verified rule-based Future-Self message variation (non-repetitive index rotation), personalized reason/starter embedding, Two-Minute Starter completion persistence (`starter_completed = 1`), daily/favorite quotes, and real SQLite analytics.
- **Reminder Reliability & Problems Fixed**:
  1. **Dismissed reminder resurrection bug (`src/services/reminderService.js`)**: Previously, `syncTaskReminder` only looked for `status IN ('pending', 'snoozed', 'triggered')`, so editing a task's title after dismissing its reminder created a duplicate `pending` row. Fixed to inspect the latest reminder row regardless of status and only re-arm if `scheduled_at` changed (or a future completed task is reopened). Verified in test **A7**.
  2. **Sleep / Restart Catch-Up**: `getUserReminders()` runs `processDueReminders()` on dashboard/API load in addition to the 1-minute `node-cron` loop, ensuring reminders scheduled while the server slept or restarted trigger cleanly on wakeup without duplicates (test **A5**).
  3. **Timezone Handling**: Reminder timestamps are converted from client `datetime-local` + `tzOffset` into canonical UTC ISO strings in SQLite, while greetings, Today's Tasks, and streaks compute local dates via `Intl.DateTimeFormat` using the user's IANA timezone.
  4. **Browser Notification Limitations**: Web `Notification` API only fires while the user has an open browser tab and has explicitly granted permission (`Notification.permission === 'granted'`). MOTIVA never sends Web Push when the browser is closed (no service worker/VAPID push server) and explicitly reports permission status in the UI.

---

## 6. Production Readiness Findings

- **`process.env.PORT` & Host Binding**: Updated `src/server.js` to bind `HOST = process.env.HOST || '0.0.0.0'` on `process.env.PORT || 3000`.
- **`/health` Endpoint**: Added stateless `GET /health` in `src/app.js` probing both `motiva.db` and `sessions.db` (verified in **A1** and live `npm start`).
- **Graceful Shutdown**: Enhanced `SIGINT`/`SIGTERM` shutdown in `src/server.js` with `server.closeIdleConnections()`, cron stop, DB/session store close, and a 5-second safety exit timer.
- **Git Exclusions**: `.gitignore` excludes `.env`, `.env.*` (except `.env.example`), `node_modules/`, and all `*.db*` files.

### Remaining Issues / Limitations

1. **In-process `node-cron` during sleep**: On Render Free tier, web services spin down after 15 minutes of inactivity, pausing `node-cron` until the next HTTP request wakes the app (catch-up runs on first request, not proactively via push while asleep).
2. **Browser Notification Scope**: Requires an active open tab and user permission; background push notifications when all tabs are closed are not implemented.
3. **Ephemeral Filesystem Incompatibility**: SQLite files (`./data/motiva.db` and `./data/sessions.db`) cannot survive redeploys or spin-downs on Render Free without either switching to PostgreSQL or upgrading to a Paid instance + Persistent Disk.

---

## 7. Render Compatibility Report (Do Not Migrate Yet)

### Option A: Render Free Web Service + Render PostgreSQL

Render Free web services have an **ephemeral filesystem** (wiped on every deploy, restart, or spin-down). To run on Render Free reliably without losing users, tasks, or sessions, the following changes would be required:

1. **Database Driver Replacement**: Replace synchronous `better-sqlite3` with an async PostgreSQL client (`pg` / connection pool via `process.env.DATABASE_URL` with SSL `{ rejectUnauthorized: false }` when required by Render).
2. **Async Refactor Across Data Layer**: Convert all synchronous `.prepare(...).get/all/run` calls in `database.js`, `authController.js`, `taskController.js`, `dashboardController.js`, `motivationController.js`, `reminderController.js`, `analyticsService.js`, `reminderService.js`, and `authMiddleware.js` to `async/await` queries using `$1, $2, ...` placeholders instead of `?`.
3. **Schema Dialect Updates**:
   - `INTEGER PRIMARY KEY AUTOINCREMENT` -> `SERIAL PRIMARY KEY`
   - `datetime('now')` -> `NOW()` (or `TIMESTAMPTZ DEFAULT NOW()`)
   - SQLite `db.transaction(...)` -> explicit `BEGIN` / `COMMIT` / `ROLLBACK` on a pooled `pg` client.
4. **Session Store Replacement**: Replace `src/config/sessionStore.js` with `connect-pg-simple` sharing the PostgreSQL `Pool` (creating a `session` table in Postgres).
5. **Free Tier Caveat**: Render Free PostgreSQL expires after 30–90 days depending on current Render free-tier terms, and the Free web service still sleeps after 15 minutes of idle traffic (so `node-cron` only ticks while awake, catching up when a user opens the app).

### Option B: Render Paid Web Service + SQLite with Persistent Disk

Keeping the **current SQLite + `better-sqlite3` architecture untouched** works cleanly on a Render Paid web service (Starter or higher) with an attached **Render Persistent Disk**:

1. **Attach a Persistent Disk in Render**: Mount a Persistent Disk (e.g., 1 GB) at `/var/data`.
2. **Configure Environment Variables in Render**:
   - `NODE_ENV=production`
   - `PORT=10000` (or Render's injected `PORT`)
   - `HOST=0.0.0.0`
   - `SESSION_SECRET=<64-char random hex string>`
   - `DB_PATH=/var/data/motiva.db`
   - `SESSION_DB_DIR=/var/data`
   - `SESSION_DB_FILE=sessions.db`
3. **Health Check Path**: Set Render's Health Check Path to `/health`.
4. **Architecture & Scaling Constraints**:
   - **Zero code rewrite required** — current `better-sqlite3`, `SqliteSessionStore`, WAL mode, and tests work out of the box.
   - **Single-instance limit**: Must run **1 web service instance** (no horizontal auto-scaling across multiple nodes, because SQLite files on a disk cannot be shared across containers).
   - **No sleep on Paid tier**: Because Paid instances stay awake continuously, the 1-minute `node-cron` reminder loop runs without sleep interruptions.

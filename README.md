# MOTIVA – Your Personal Productivity Companion

> **"Small Steps. Strong Mind. Big Achievements."**

MOTIVA is a full-stack motivational task management web application built with Node.js, Express.js, EJS, and PostgreSQL (`pg` + `connect-pg-simple`). Designed for Internship Task 2 (Task Management Application) and ready for **Render Free Web Service + PostgreSQL**, it combines purposeful task organization with compassionate psychology-backed features.

---

## Main Features

- **Secure Authentication & User Isolation**:
  - Registration (`/register`), login (`/login`) with 30-day "Remember me", and logout (`POST /logout`).
  - `bcryptjs` password hashing (12 salt rounds), email uniqueness validation, and password complexity rules.
  - Persistent PostgreSQL-backed sessions (`express-session` + `connect-pg-simple`), Helmet security headers, timing-safe CSRF token verification, parameterized SQL queries, and strict per-user authorization checks.
- **Personalized Dynamic Dashboard (`/dashboard`)**:
  - Timezone-aware local greeting (`Good morning/afternoon/evening, [User Name]!`), today's date, daily motivational quote, and dynamic encouragement banner.
  - Real PostgreSQL statistics: Total, Completed, Pending, In-Progress, Overdue, and Daily Completion Percentage with progress bar.
  - Interactive Chart.js visualizations (Daily Distribution & Weekly Progress), Today's Tasks, Upcoming Deadlines, Upcoming Reminders, and Recent Activity feed.
- **Complete Task Management (CRUD)**:
  - Dedicated views for **All Tasks** (`/tasks`), **Today's Tasks** (`/tasks/today`), **Upcoming Tasks** (`/tasks/upcoming`), **Completed Tasks** (`/tasks/completed`), Full Task Form (`/tasks/new`, `/tasks/:id/edit`), Quick Create Modal, and Delete Confirmation Dialog.
  - Categories (`Personal`, `Education`, `Work`, `Projects`, `Health`, `Other`), priorities (`Low`, `Medium`, `High`, `Urgent`), statuses (`Pending`, `In Progress`, `Completed`), case-insensitive `ILIKE` search, filters, and sorting.
- **Signature Feature – Future-Self Motivation Engine**:
  - Captures *why* a task matters and the *smallest 2-minute action*.
  - Rule-based message generator (zero external AI APIs) crafts non-repetitive, shame-free encouragement cards using the user's own purpose and starter action when reminders arrive or tasks become overdue.
- **Unique Feature – "Just Start" Two-Minute Starter**:
  - Every task includes a `"START MY 2-MINUTE ACTION"` button that launches a focused `02:00` countdown timer with progress bar and one-click starter completion tracking.
- **Smart Reminder System**:
  - Background `node-cron` scheduler checks due reminders every minute inside PostgreSQL transactions (`FOR UPDATE SKIP LOCKED`), plus automatic sleep/restart catch-up on dashboard load.
  - In-app reminder drawer and optional Browser Notification API alerts (honestly reflecting browser permission state).
  - Snooze reminders (`5m`, `15m`, `1h`), Reschedule, Dismiss, or Mark Completed.
- **Motivation Center & Productivity Tracker**:
  - 6 quote categories (`Discipline`, `Consistency`, `Learning`, `Career growth`, `Focus`, `Self-confidence`), daily quote rotation, Favorite Quotes, Personal Goals CRUD, Achievement Milestones, Small-Step Suggestions, Chart.js trend & category charts, gentle consistency streak, and Completed Task History.

---

## Technology Stack

- **Frontend**: HTML5, CSS3, Vanilla JavaScript, EJS templates, Chart.js
- **Backend**: Node.js, Express.js
- **Database & Sessions**: PostgreSQL (`pg` connection pool + `connect-pg-simple`)
- **Authentication & Security**: `express-session`, `bcryptjs`, `helmet`, `express-validator`, `cookie-parser`, custom timing-safe CSRF middleware
- **Scheduling & Config**: `node-cron`, `dotenv`
- **Testing & Migration Tools**: `node:test`, `node:assert`, `supertest`, `better-sqlite3` (devDependency for SQLite backup/migration scripts)

---

## Project Folder Structure

```text
.
├── data/                         # Local SQLite backups & legacy SQLite files (gitignored)
├── public/
│   ├── css/styles.css            # Responsive design system
│   └── js/
│       ├── app.js                # Interactive modals, 2-min timer, reminders, timezone sync
│       └── charts.js             # Chart.js renderers fed by real PostgreSQL analytics
├── scripts/
│   ├── backup-sqlite.js          # Safe SQLite snapshot + integrity check
│   └── migrate-sqlite-to-pg.js   # Idempotent SQLite -> PostgreSQL data migration script
├── src/
│   ├── config/
│   │   └── database.js           # PostgreSQL pool, schema initialization, indexes, transactions
│   ├── controllers/
│   │   ├── authController.js
│   │   ├── dashboardController.js
│   │   ├── motivationController.js
│   │   ├── reminderController.js
│   │   └── taskController.js
│   ├── middleware/
│   │   └── authMiddleware.js     # asyncHandler, auth guards, CSRF protection, safe redirects
│   ├── routes/
│   │   ├── authRoutes.js
│   │   ├── dashboardRoutes.js
│   │   ├── reminderRoutes.js
│   │   └── taskRoutes.js
│   ├── services/
│   │   ├── analyticsService.js   # Timezone-aware metrics, streaks, chart series
│   │   ├── motivationService.js  # Quotes, Future-Self Engine, encouragement, milestones
│   │   └── reminderService.js    # Reminder sync, snooze, reschedule, node-cron processor
│   ├── app.js                    # Express app factory + /health endpoint
│   └── server.js                 # HTTP server (0.0.0.0:PORT) & graceful shutdown
├── tests/
│   ├── motiva.test.js            # 18 integration & security tests (PostgreSQL)
│   └── production-audit.test.js  # 9 production readiness & audit tests (PostgreSQL)
├── views/                        # EJS templates & partials
├── .env.example
├── .gitignore
├── BACKEND_PRODUCTION_AUDIT.md
├── FINAL_SUBMISSION_CHECKLIST.md
├── RENDER_DEPLOYMENT_GUIDE.md
├── package.json
└── README.md
```

---

## Installation & Local Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   Create `.env` from `.env.example` (never commit `.env`):
   ```env
   NODE_ENV=development
   PORT=3000
   HOST=0.0.0.0
   SESSION_SECRET=replace_with_a_secure_random_string
   DATABASE_URL=postgresql://user:password@host:5432/motiva
   PGSSL=true
   ```
   - For local development against Render PostgreSQL, use the **External Database URL** with `PGSSL=true`.
   - For production on Render Web Service, use the **Internal Database URL**.

3. **Schema & Data Migration (if upgrading from SQLite)**:
   ```bash
   # 1. Back up existing SQLite databases to data/backups/
   npm run migrate:backup

   # 2. Migrate existing SQLite rows into PostgreSQL (safe & idempotent)
   npm run migrate:pg
   ```
   On normal startup (`npm start`), `src/config/database.js` also initializes all PostgreSQL tables and indexes idempotently (`CREATE TABLE IF NOT EXISTS`).

4. **Run locally**:
   ```bash
   npm start
   ```
   Open `http://localhost:3000` (health check at `http://localhost:3000/health`).

---

## Running Tests

Run the full automated integration, security, and production-readiness test suite against PostgreSQL (uses isolated temporary schemas and cleans up automatically):

```bash
npm test
```

---

## Deployment on Render (Free Web Service + PostgreSQL)

See **[RENDER_DEPLOYMENT_GUIDE.md](RENDER_DEPLOYMENT_GUIDE.md)** for full step-by-step instructions covering GitHub push, Render PostgreSQL connection (Internal vs External URL), Web Service setup (`npm install --omit=dev`, `npm start`, `/health`), production testing on laptop and mobile, and troubleshooting.

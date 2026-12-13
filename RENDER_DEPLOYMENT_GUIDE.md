# MOTIVA – Render Free Web Service + PostgreSQL Deployment Guide

This guide walks through deploying **MOTIVA – Your Personal Productivity Companion** on **Render** using the **Free Web Service** and **Render PostgreSQL (`motiva-db`)**, so you can access MOTIVA securely from your laptop and mobile phone over HTTPS.

---

## 1. Prerequisites

- A GitHub account with your MOTIVA repository pushed (without `.env`, `node_modules/`, or `data/*.db*`).
- A Render account (`https://dashboard.render.com`).
- Your existing Render PostgreSQL database (`motiva-db`) in **Available** state.

---

## 2. Verify GitHub Readiness Locally

Before pushing to GitHub, confirm secrets and local database backups are ignored:

```bash
git status
```

Ensure **none** of the following appear as staged/untracked files:
- `.env`
- `node_modules/`
- `data/*.db`, `data/*.db-wal`, `data/*.db-shm`
- `data/backups/`

Push your repository:

```bash
git init
git add .
git commit -m "feat: migrate MOTIVA to PostgreSQL for Render deployment"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

---

## 3. Connect Render PostgreSQL (`motiva-db`)

1. Open your Render Dashboard $\rightarrow$ **`motiva-db`**.
2. Click **Connect** and copy the **Internal Database URL** (starts with `postgresql://...@dpg-.../motiva`).
   - **Important:** Use the **Internal Database URL** on the Render Web Service (private network, faster, no external bandwidth).
   - Use the **External Database URL** (`...postgres.render.com/...`) **only** from your local laptop for local migration or testing (`PGSSL=true`).
3. Verify both your PostgreSQL instance and your upcoming Web Service are in the **same Render Region** (e.g., Singapore).

---

## 4. Create the Render Free Web Service

1. In Render Dashboard, click **New +** $\rightarrow$ **Web Service**.
2. Connect your GitHub repository and select the `main` branch.
3. Configure the Web Service settings:
   - **Name:** `motiva` (or your preferred subdomain)
   - **Region:** Same region as `motiva-db`
   - **Branch:** `main`
   - **Runtime:** `Node`
   - **Build Command:** `npm install --omit=dev`
   - **Start Command:** `npm start`
   - **Instance Type:** **Free** ($0/month)
4. Under **Advanced**, set:
   - **Health Check Path:** `/health`

---

## 5. Configure Render Environment Variables

In your Render Web Service $\rightarrow$ **Environment** tab, add:

| Key | Value | Notes |
| --- | --- | --- |
| `NODE_ENV` | `production` | Enables secure HTTPS cookies (`trust proxy` + `Secure` flag) and strict `SESSION_SECRET` validation |
| `HOST` | `0.0.0.0` | Required so Render's router binds to the container interface |
| `DATABASE_URL` | *Paste Render **Internal Database URL*** | Connects to `motiva-db` over Render's private network |
| `PGSSL` | `true` | Ensures TLS encryption (`rejectUnauthorized: false` for Render Postgres certificates) |
| `SESSION_SECRET` | *Generate a 64+ char random hex string* | Run locally: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `APP_NAME` | `MOTIVA` | Optional app display metadata |
| `APP_URL` | `https://<your-service>.onrender.com` | Replace after Render assigns your URL |

*(Do **not** set `PORT` manually unless required; Render injects `PORT` automatically and `src/server.js` reads `process.env.PORT`.)*

---

## 6. Deploy & Verify in Production

1. Click **Create Web Service** (or **Manual Deploy $\rightarrow$ Deploy latest commit**).
2. Watch the Render **Logs** tab until you see:
   - `Listening on http://0.0.0.0:...`
   - `Database: PostgreSQL connected`
   - `Environment: production`
3. Test the health endpoint in your browser:
   ```text
   https://<your-service>.onrender.com/health
   ```
   Expected JSON (`HTTP 200`):
   ```json
   {
     "status": "ok",
     "service": "MOTIVA",
     "database": "connected",
     "sessions": "connected"
   }
   ```
4. Open `https://<your-service>.onrender.com` on both your **laptop** and **mobile phone**:
   - Sign in with your migrated account (or register a new account).
   - Create a task with a Personal Reason, Two-Minute Starter, and Reminder.
   - Refresh the page and verify session persistence and PostgreSQL data persistence.
   - Test the Two-Minute Starter countdown, Motivation Center, and Productivity charts.

---

## 7. Troubleshooting

- **Startup fails with `SESSION_SECRET` error**: Ensure `SESSION_SECRET` in Render Environment Variables is at least 32 characters and does not contain `replace_with` or `dev_session_secret`.
- **Database connection fails (`ECONNREFUSED` or SSL error)**: Confirm you pasted the **Internal Database URL** (matching the same Render region) and set `PGSSL=true`.
- **Session cookie doesn't stick on login**: Ensure `NODE_ENV=production` is set (`app.set('trust proxy', 1)` is active behind Render's HTTPS proxy) and you are visiting the `https://` URL.
- **First load takes 30–50 seconds**: Normal behavior on Render Free tier when waking from 15 minutes of inactivity. Missed reminders during sleep catch up automatically when `/dashboard` or `/api/reminders` loads.
- **Free PostgreSQL Expiration**: Render Free PostgreSQL databases have a limited free lifespan (check your Render dashboard expiration date) and should be exported with `pg_dump` before expiry if you want to keep data long-term.

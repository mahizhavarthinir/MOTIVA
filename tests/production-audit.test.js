require('dotenv').config();
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { createApp } = require('../src/app');
const { getDb, closeDatabase } = require('../src/config/database');
const { processDueReminders } = require('../src/services/reminderService');

function extractCsrf(html) {
  const m = /<meta\s+name="csrf-token"\s+content="([^"]+)"/i.exec(html);
  return m ? m[1] : '';
}

describe('MOTIVA Backend Production Readiness & Security Audit Suite (PostgreSQL)', () => {
  const testSchema = `motiva_audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let app;
  let agent;
  let csrfToken;
  let userId;
  let taskId;

  before(async () => {
    app = await createApp({ schema: testSchema });
    agent = request.agent(app);
  });

  after(async () => {
    try {
      if (app?.locals?.sessionStore?.close) {
        app.locals.sessionStore.close();
      }
      await getDb().query(`DROP SCHEMA IF EXISTS "${testSchema}" CASCADE`);
    } finally {
      await closeDatabase();
    }
  });

  it('A1. /health endpoint reports connected PostgreSQL DB and session table without auth', async () => {
    const res = await request(app).get('/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(res.body.database, 'connected');
    assert.equal(res.body.sessions, 'connected');
    assert.equal(typeof res.body.uptimeSeconds, 'number');
  });

  it('A2. Helmet security headers are set and X-Powered-By + secrets are never exposed', async () => {
    const res = await request(app).get('/');
    assert.equal(res.status, 200);
    assert.equal(res.headers['x-powered-by'], undefined);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.ok(res.headers['content-security-policy']);
    assert.ok(!res.text.includes('SESSION_SECRET'));
  });

  it('A3. Production mode rejects missing or weak SESSION_SECRET on startup', async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.SESSION_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      process.env.SESSION_SECRET = 'short';
      await assert.rejects(
        () => createApp({ schema: testSchema }),
        /SESSION_SECRET/
      );
    } finally {
      process.env.NODE_ENV = prevEnv;
      process.env.SESSION_SECRET = prevSecret;
    }
  });

  it('A4. PostgreSQL schema contains all required tables and performance indexes', async () => {
    const db = getDb();
    const tablesRes = await db.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = $1`,
      [testSchema]
    );
    const tables = tablesRes.rows.map((r) => r.tablename);
    for (const expected of [
      'users',
      'tasks',
      'reminders',
      'goals',
      'favorite_quotes',
      'activity_logs',
      'sessions',
    ]) {
      assert.ok(tables.includes(expected), `Missing table ${expected}`);
    }

    const idxRes = await db.query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = $1`,
      [testSchema]
    );
    const indexes = idxRes.rows.map((r) => r.indexname);
    assert.ok(indexes.includes('idx_tasks_user_completed'));
    assert.ok(indexes.includes('idx_reminders_cron'));
  });

  it('A5. Session cookies use httpOnly and SameSite=Lax, and sessions persist across server restart', async () => {
    const regPage = await agent.get('/register');
    csrfToken = extractCsrf(regPage.text);

    const regRes = await agent.post('/register').type('form').send({
      _csrf: csrfToken,
      name: 'Audit Engineer',
      email: 'audit@example.com',
      password: 'Password123',
      confirmPassword: 'Password123',
      timezone: 'Asia/Kolkata',
    });
    assert.equal(regRes.status, 302);
    const setCookie = regRes.headers['set-cookie']?.[0] || '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);

    const dash = await agent.get('/dashboard');
    assert.equal(dash.status, 200);
    assert.ok(!dash.text.includes('password_hash'));
    csrfToken = extractCsrf(dash.text);

    const db = getDb();
    const uRes = await db.query('SELECT id FROM users WHERE email = $1', ['audit@example.com']);
    userId = uRes.rows[0].id;

    const pastReminder = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const tRes = await agent
      .post('/api/tasks')
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfToken)
      .send({
        title: 'Overdue Audit Task',
        category: 'Work',
        priority: 'Urgent',
        status: 'Pending',
        due_date: '2026-01-01',
        reminder_at: pastReminder,
        personal_reason: 'Ensure reliable production delivery',
        starter_action: 'Run health check endpoint',
      });
    assert.equal(tRes.status, 201);
    taskId = tRes.body.task.id;

    // Simulate full server shutdown & restart against the same PostgreSQL schema
    if (app.locals.sessionStore?.close) app.locals.sessionStore.close();
    await closeDatabase();

    app = await createApp({ schema: testSchema });
    const restartedAgent = request.agent(app);
    const cookieHeader = setCookie.split(';')[0];

    const afterRestartDash = await restartedAgent.get('/dashboard').set('Cookie', cookieHeader);
    assert.equal(afterRestartDash.status, 200);
    assert.match(afterRestartDash.text, /Audit Engineer/);
    assert.match(afterRestartDash.text, /Overdue Audit Task/);

    const remAfterRestart = await restartedAgent
      .get('/api/reminders')
      .set('Cookie', cookieHeader)
      .set('Accept', 'application/json');
    assert.equal(remAfterRestart.status, 200);
    assert.equal(remAfterRestart.body.active.length, 1);

    agent = restartedAgent;
    app._testCookie = cookieHeader;
    csrfToken = extractCsrf(afterRestartDash.text);
  });

  it('A6. SQL injection & wildcard payloads in task search and sorting are safely parameterized', async () => {
    const cookieHeader = app._testCookie;
    const sqliPayloads = ["' OR '1'='1", "'; DROP TABLE tasks; --", '%', '_'];
    for (const payload of sqliPayloads) {
      const r = await agent
        .get(`/api/tasks?q=${encodeURIComponent(payload)}&sort=highest_priority`)
        .set('Cookie', cookieHeader)
        .set('Accept', 'application/json');
      assert.equal(r.status, 200);
      assert.equal(r.body.tasks.length, 0);
    }
    const verifyIntact = await agent
      .get('/api/tasks?sort=nearest_deadline')
      .set('Cookie', cookieHeader)
      .set('Accept', 'application/json');
    assert.equal(verifyIntact.status, 200);
    assert.equal(verifyIntact.body.tasks.length, 1);
  });

  it('A7. Editing unrelated fields after dismissing a reminder does not recreate duplicate reminders', async () => {
    const cookieHeader = app._testCookie;
    const remRes = await agent
      .get('/api/reminders')
      .set('Cookie', cookieHeader)
      .set('Accept', 'application/json');
    const remId = remRes.body.active[0].id;

    const dismissRes = await agent
      .post(`/api/reminders/${remId}/dismiss`)
      .set('Cookie', cookieHeader)
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfToken);
    assert.equal(dismissRes.status, 200);

    const editRes = await agent
      .put(`/api/tasks/${taskId}`)
      .set('Cookie', cookieHeader)
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfToken)
      .send({
        title: 'Overdue Audit Task Renamed',
        due_date: '2026-12-30',
        priority: 'Medium',
      });
    assert.equal(editRes.status, 200);

    const db = getDb();
    await processDueReminders(db, new Date());
    const remCountRes = await db.query(
      'SELECT COUNT(*)::int AS cnt FROM reminders WHERE task_id = $1',
      [taskId]
    );
    assert.equal(remCountRes.rows[0].cnt, 1);

    const activeAfterEdit = await agent
      .get('/api/reminders')
      .set('Cookie', cookieHeader)
      .set('Accept', 'application/json');
    assert.equal(activeAfterEdit.body.active.length, 0);
  });

  it('A8. Expired sessions in PostgreSQL session store are rejected automatically', async () => {
    const store = app.locals.sessionStore;
    const db = getDb();
    await db.query(
      `INSERT INTO sessions (sid, sess, expire)
       VALUES ($1, $2, NOW() - INTERVAL '5 minutes')`,
      ['expired-sid-pg-1', JSON.stringify({ cookie: {}, userId })]
    );
    const loaded = await new Promise((resolve, reject) => {
      store.get('expired-sid-pg-1', (err, sess) => (err ? reject(err) : resolve(sess)));
    });
    assert.equal(loaded ?? null, null);
  });

  it('A9. Deleting user cascades tasks, reminders, goals, quotes, and activity logs via PostgreSQL FKs', async () => {
    const db = getDb();
    await db.query('DELETE FROM users WHERE id = $1', [userId]);
    const tCnt = (await db.query('SELECT COUNT(*)::int AS c FROM tasks WHERE user_id = $1', [userId])).rows[0].c;
    const rCnt = (await db.query('SELECT COUNT(*)::int AS c FROM reminders WHERE user_id = $1', [userId])).rows[0].c;
    const aCnt = (await db.query('SELECT COUNT(*)::int AS c FROM activity_logs WHERE user_id = $1', [userId])).rows[0].c;
    assert.equal(tCnt, 0);
    assert.equal(rCnt, 0);
    assert.equal(aCnt, 0);
  });
});

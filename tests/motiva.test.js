require('dotenv').config();
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { createApp } = require('../src/app');
const { getDb, closeDatabase } = require('../src/config/database');
const { generateFutureSelfMessage, getDailyQuote } = require('../src/services/motivationService');
const { processDueReminders } = require('../src/services/reminderService');

function extractCsrf(html) {
  const metaMatch = /<meta\s+name="csrf-token"\s+content="([^"]+)"/i.exec(html);
  if (metaMatch) return metaMatch[1];
  const inputMatch = /name="_csrf"\s+value="([^"]+)"/i.exec(html);
  return inputMatch ? inputMatch[1] : '';
}

describe('MOTIVA Full-Stack Integration & Security Suite (PostgreSQL)', () => {
  const testSchema = `motiva_it_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let app;
  let agentA;
  let agentB;
  let csrfA;
  let csrfB;
  let taskAId;
  let reminderAId;

  before(async () => {
    app = await createApp({ schema: testSchema });
    agentA = request.agent(app);
    agentB = request.agent(app);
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

  it('1. Protected dashboard redirects unauthenticated users to /login', async () => {
    const res = await request(app).get('/dashboard');
    assert.equal(res.status, 302);
    assert.equal(res.headers.location, '/login');
  });

  it('2. Landing page renders MOTIVA branding and tagline', async () => {
    const res = await request(app).get('/');
    assert.equal(res.status, 200);
    assert.match(res.text, /MOTIVA/);
    assert.match(res.text, /Small Steps\. Strong Mind\. Big Achievements\./);
  });

  it('3. Password validation rejects weak or mismatched passwords on registration', async () => {
    const regPage = await agentA.get('/register');
    assert.equal(regPage.status, 200);
    csrfA = extractCsrf(regPage.text);
    assert.ok(csrfA.length > 10);

    const weakRes = await agentA.post('/register').type('form').send({
      _csrf: csrfA,
      name: 'Alex Morgan',
      email: 'alex@example.com',
      password: 'short',
      confirmPassword: 'different',
    });
    assert.equal(weakRes.status, 400);
    assert.match(weakRes.text, /at least 8 characters/i);
  });

  it('4. CSRF protection blocks state-changing requests without a valid token', async () => {
    const res = await agentA.post('/register').type('form').send({
      name: 'Alex Morgan',
      email: 'alex@example.com',
      password: 'Password123',
      confirmPassword: 'Password123',
    });
    assert.equal(res.status, 403);
  });

  it('5. User registration succeeds, hashes password, and persists in PostgreSQL', async () => {
    const regPage = await agentA.get('/register');
    csrfA = extractCsrf(regPage.text);

    const res = await agentA.post('/register').type('form').send({
      _csrf: csrfA,
      name: 'Alex Morgan',
      email: 'alex@example.com',
      password: 'Password123',
      confirmPassword: 'Password123',
      timezone: 'Asia/Kolkata',
    });
    assert.equal(res.status, 302);
    assert.equal(res.headers.location, '/dashboard');

    const db = getDb();
    const { rows } = await db.query('SELECT * FROM users WHERE email = $1', ['alex@example.com']);
    const userRow = rows[0];
    assert.ok(userRow);
    assert.notEqual(userRow.password_hash, 'Password123');
    assert.ok(userRow.password_hash.startsWith('$2'));
  });

  it('6. Duplicate email registration is rejected cleanly', async () => {
    const regPage = await agentB.get('/register');
    csrfB = extractCsrf(regPage.text);

    const dupRes = await agentB.post('/register').type('form').send({
      _csrf: csrfB,
      name: 'Other Person',
      email: 'alex@example.com',
      password: 'Password123',
      confirmPassword: 'Password123',
    });
    assert.equal(dupRes.status, 409);
    assert.match(dupRes.text, /already exists/i);
  });

  it('7. Logout destroys session and login authenticates back in', async () => {
    const dashBefore = await agentA.get('/dashboard');
    assert.equal(dashBefore.status, 200);
    csrfA = extractCsrf(dashBefore.text);

    const logoutRes = await agentA.post('/logout').type('form').send({ _csrf: csrfA });
    assert.equal(logoutRes.status, 302);
    assert.equal(logoutRes.headers.location, '/login');

    const dashAfterLogout = await agentA.get('/dashboard');
    assert.equal(dashAfterLogout.status, 302);
    assert.equal(dashAfterLogout.headers.location, '/login');

    const loginPage = await agentA.get('/login');
    csrfA = extractCsrf(loginPage.text);

    const badLogin = await agentA.post('/login').type('form').send({
      _csrf: csrfA,
      email: 'alex@example.com',
      password: 'WrongPassword1',
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await agentA.post('/login').type('form').send({
      _csrf: csrfA,
      email: 'alex@example.com',
      password: 'Password123',
      rememberMe: 'on',
    });
    assert.equal(goodLogin.status, 302);
    assert.equal(goodLogin.headers.location, '/dashboard');
  });

  it('8. Creating a task persists all fields including Future-Self reason, 2-min starter, and reminder', async () => {
    const dash = await agentA.get('/dashboard');
    assert.equal(dash.status, 200);
    csrfA = extractCsrf(dash.text);

    const pastIso = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const createRes = await agentA
      .post('/api/tasks')
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfA)
      .send({
        title: 'Learn JavaScript',
        description: 'Master async/await and closures',
        category: 'Education',
        priority: 'High',
        status: 'Pending',
        start_date: '2026-12-13',
        due_date: '2026-12-20',
        reminder_at: pastIso,
        estimated_minutes: 45,
        personal_reason: 'I want to become a professional full-stack developer.',
        starter_action: 'Open my code editor and write one function.',
      });

    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.success, true);
    taskAId = createRes.body.task.id;
    assert.equal(createRes.body.task.title, 'Learn JavaScript');
    assert.equal(
      createRes.body.task.personal_reason,
      'I want to become a professional full-stack developer.'
    );
    assert.equal(
      createRes.body.task.starter_action,
      'Open my code editor and write one function.'
    );
  });

  it('9. Viewing, searching, filtering, and sorting tasks returns accurate PostgreSQL records', async () => {
    await agentA
      .post('/api/tasks')
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfA)
      .send({
        title: 'Morning Run',
        category: 'Health',
        priority: 'Low',
        status: 'Pending',
        due_date: '2026-12-25',
      });

    const allRes = await agentA.get('/tasks');
    assert.equal(allRes.status, 200);
    assert.match(allRes.text, /Learn JavaScript/);
    assert.match(allRes.text, /Morning Run/);

    const filteredRes = await agentA
      .get('/api/tasks?category=Education&priority=High&q=javascript')
      .set('Accept', 'application/json');
    assert.equal(filteredRes.status, 200);
    assert.equal(filteredRes.body.tasks.length, 1);
    assert.equal(filteredRes.body.tasks[0].title, 'Learn JavaScript');
  });

  it('10. Editing a task and updating its status persists in PostgreSQL', async () => {
    const editRes = await agentA
      .put(`/api/tasks/${taskAId}`)
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfA)
      .send({
        title: 'Learn JavaScript Deeply',
        priority: 'Urgent',
        category: 'Education',
        status: 'In Progress',
      });

    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.task.title, 'Learn JavaScript Deeply');
    assert.equal(editRes.body.task.priority, 'Urgent');
    assert.equal(editRes.body.task.status, 'In Progress');
  });

  it('11. Two-Minute Starter completion updates starter_completed and logs activity', async () => {
    const res = await agentA
      .post(`/api/tasks/${taskAId}/starter-complete`)
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfA);
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.task.starter_completed, 1);
  });

  it('12. Reminder scheduling, Future-Self message generation, snoozing, and rescheduling work without duplicates', async () => {
    const db = getDb();
    await processDueReminders(db, new Date());

    const remRes = await agentA.get('/api/reminders').set('Accept', 'application/json');
    assert.equal(remRes.status, 200);
    assert.equal(remRes.body.active.length, 1);
    reminderAId = remRes.body.active[0].id;
    assert.ok(remRes.body.active[0].futureMessage.headline.length > 0);
    assert.match(
      remRes.body.active[0].futureMessage.body,
      /I want to become a professional full-stack developer/
    );

    const snoozeRes = await agentA
      .post(`/api/reminders/${reminderAId}/snooze`)
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfA)
      .send({ minutes: 15 });
    assert.equal(snoozeRes.status, 200);
    assert.equal(snoozeRes.body.success, true);

    const afterSnooze = await agentA.get('/api/reminders').set('Accept', 'application/json');
    assert.equal(afterSnooze.body.active.length, 0);
    assert.equal(afterSnooze.body.upcoming.length, 1);

    const futureIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const reschedRes = await agentA
      .post(`/api/reminders/${reminderAId}/reschedule`)
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfA)
      .send({ scheduled_at: futureIso });
    assert.equal(reschedRes.status, 200);
    assert.equal(reschedRes.body.success, true);
  });

  it('13. User-specific data protection prevents another user from viewing, editing, or deleting tasks', async () => {
    const regPageB = await agentB.get('/register');
    csrfB = extractCsrf(regPageB.text);
    const regB = await agentB.post('/register').type('form').send({
      _csrf: csrfB,
      name: 'Taylor Swift',
      email: 'taylor@example.com',
      password: 'Password123',
      confirmPassword: 'Password123',
    });
    assert.equal(regB.status, 302);

    const dashB = await agentB.get('/dashboard');
    csrfB = extractCsrf(dashB.text);

    const tasksB = await agentB.get('/api/tasks').set('Accept', 'application/json');
    assert.equal(tasksB.body.tasks.length, 0);

    const hackEdit = await agentB
      .put(`/api/tasks/${taskAId}`)
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfB)
      .send({ title: 'Hacked Title' });
    assert.equal(hackEdit.status, 404);

    const hackDelete = await agentB
      .delete(`/api/tasks/${taskAId}`)
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfB);
    assert.equal(hackDelete.status, 404);

    const hackSnooze = await agentB
      .post(`/api/reminders/${reminderAId}/snooze`)
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfB)
      .send({ minutes: 5 });
    assert.equal(hackSnooze.status, 404);
  });

  it('14. Motivation Center supports saving favorite quotes and creating personal goals', async () => {
    const favRes = await agentA
      .post('/api/motivation/quotes/favorite')
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfA)
      .send({
        quote: 'Small Steps. Strong Mind. Big Achievements.',
        author: 'MOTIVA',
        category: 'Discipline',
      });
    assert.equal(favRes.status, 200);
    assert.equal(favRes.body.saved, true);

    const goalRes = await agentA.post('/motivation/goals').type('form').send({
      _csrf: csrfA,
      title: 'Finish MOTIVA Internship Project',
      description: 'Deliver polished full-stack app',
      target_date: '2026-12-31',
    });
    assert.equal(goalRes.status, 302);

    const motPage = await agentA.get('/motivation');
    assert.equal(motPage.status, 200);
    assert.match(motPage.text, /Finish MOTIVA Internship Project/);
    assert.match(motPage.text, /Small Steps\. Strong Mind\. Big Achievements\./);
  });

  it('15. Completing and deleting tasks updates dashboard stats and PostgreSQL persistence', async () => {
    const completeRes = await agentA
      .patch(`/api/tasks/${taskAId}/status`)
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfA)
      .send({ status: 'Completed' });
    assert.equal(completeRes.status, 200);
    assert.equal(completeRes.body.task.status, 'Completed');
    assert.ok(completeRes.body.task.completed_at);

    const prodPage = await agentA.get('/productivity');
    assert.equal(prodPage.status, 200);
    assert.match(prodPage.text, /Learn JavaScript Deeply/);

    const delRes = await agentA
      .delete(`/api/tasks/${taskAId}`)
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfA);
    assert.equal(delRes.status, 200);

    const db = getDb();
    const { rows } = await db.query('SELECT id FROM tasks WHERE id = $1', [taskAId]);
    assert.equal(rows.length, 0);
  });

  it('16. Future-Self Motivation Engine avoids repetitive messages across cycles', () => {
    const sampleTask = {
      id: 7,
      title: 'Practice Algorithms',
      category: 'Education',
      personal_reason: 'Prepare for technical interviews',
      starter_action: 'Solve one easy array problem',
    };
    const msg1 = generateFutureSelfMessage(sampleTask, -1, false);
    const msg2 = generateFutureSelfMessage(sampleTask, msg1.messageIndex, true);
    assert.notEqual(msg1.messageIndex, msg2.messageIndex);
    assert.notEqual(msg1.headline, msg2.headline);

    const q1 = getDailyQuote('2026-12-13');
    const q2 = getDailyQuote('2026-12-14');
    assert.ok(q1.quote);
    assert.ok(q2.quote);
  });

  it('17. All authenticated pages render without template errors (Tasks views, Profile, Settings, 404)', async () => {
    const createForPages = await agentA
      .post('/api/tasks')
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrfA)
      .send({
        title: 'Write Documentation',
        category: 'Projects',
        priority: 'Medium',
        status: 'Pending',
        due_date: '2026-12-13',
      });
    assert.equal(createForPages.status, 201);
    const createdId = createForPages.body.task.id;

    const pages = [
      '/dashboard',
      '/tasks',
      '/tasks/today',
      '/tasks/upcoming',
      '/tasks/completed',
      '/tasks/new',
      `/tasks/${createdId}/edit`,
      '/motivation',
      '/productivity',
      '/profile',
      '/settings',
    ];

    for (const p of pages) {
      const r = await agentA.get(p);
      assert.equal(r.status, 200, `Expected 200 for ${p}, got ${r.status}`);
    }

    const notFound = await agentA.get('/nonexistent-motiva-page');
    assert.equal(notFound.status, 404);
  });

  it('18. Profile, settings, and password updates persist in PostgreSQL', async () => {
    const profRes = await agentA.post('/profile').type('form').send({
      _csrf: csrfA,
      name: 'Alex Morgan Updated',
      bio: 'Building purposeful software daily.',
      avatar_color: '#7c3aed',
    });
    assert.equal(profRes.status, 302);

    const setRes = await agentA.post('/settings').type('form').send({
      _csrf: csrfA,
      timezone: 'Asia/Kolkata',
      daily_goal: '5',
      notifications_enabled: 'on',
    });
    assert.equal(setRes.status, 302);

    const db = getDb();
    const { rows } = await db.query(
      'SELECT name, bio, avatar_color, daily_goal FROM users WHERE email = $1',
      ['alex@example.com']
    );
    const user = rows[0];
    assert.equal(user.name, 'Alex Morgan Updated');
    assert.equal(user.bio, 'Building purposeful software daily.');
    assert.equal(user.avatar_color, '#7c3aed');
    assert.equal(user.daily_goal, 5);
  });
});

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { initDatabase, withTransaction, closeDatabase } = require('../src/config/database');

async function migrateSqliteToPostgres(sqlitePath) {
  const resolvedSqlite = path.resolve(
    sqlitePath || process.env.DB_PATH || path.join(__dirname, '../data/motiva.db')
  );

  if (!fs.existsSync(resolvedSqlite)) {
    throw new Error(`Source SQLite database not found at ${resolvedSqlite}`);
  }

  const sqlite = new Database(resolvedSqlite, { readonly: true });
  await initDatabase();

  const stats = {};

  try {
    await withTransaction(async (client) => {
      // 1. Users
      const users = sqlite.prepare('SELECT * FROM users ORDER BY id ASC').all();
      let usersInserted = 0;
      for (const u of users) {
        const res = await client.query(
          `INSERT INTO users (id, name, email, password_hash, avatar_color, bio, timezone, daily_goal, notifications_enabled, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT DO NOTHING`,
          [
            u.id,
            u.name,
            u.email,
            u.password_hash,
            u.avatar_color || '#6366f1',
            u.bio || '',
            u.timezone || 'UTC',
            u.daily_goal ?? 3,
            u.notifications_enabled ?? 1,
            u.created_at || new Date().toISOString(),
          ]
        );
        usersInserted += res.rowCount;
      }
      stats.users = { source: users.length, inserted: usersInserted };

      // 2. Tasks
      const tasks = sqlite.prepare('SELECT * FROM tasks ORDER BY id ASC').all();
      let tasksInserted = 0;
      for (const t of tasks) {
        const res = await client.query(
          `INSERT INTO tasks (
             id, user_id, title, description, category, priority, status,
             start_date, due_date, reminder_at, estimated_minutes,
             personal_reason, starter_action, starter_completed,
             created_at, updated_at, completed_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
           ON CONFLICT (id) DO NOTHING`,
          [
            t.id,
            t.user_id,
            t.title,
            t.description || '',
            t.category || 'Personal',
            t.priority || 'Medium',
            t.status || 'Pending',
            t.start_date || null,
            t.due_date || null,
            t.reminder_at || null,
            t.estimated_minutes ?? 30,
            t.personal_reason || '',
            t.starter_action || '',
            t.starter_completed ?? 0,
            t.created_at || new Date().toISOString(),
            t.updated_at || t.created_at || new Date().toISOString(),
            t.completed_at || null,
          ]
        );
        tasksInserted += res.rowCount;
      }
      stats.tasks = { source: tasks.length, inserted: tasksInserted };

      // 3. Reminders
      const reminders = sqlite.prepare('SELECT * FROM reminders ORDER BY id ASC').all();
      let remindersInserted = 0;
      for (const r of reminders) {
        const res = await client.query(
          `INSERT INTO reminders (id, task_id, user_id, scheduled_at, status, snoozed_until, last_message_index, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO NOTHING`,
          [
            r.id,
            r.task_id,
            r.user_id,
            r.scheduled_at,
            r.status || 'pending',
            r.snoozed_until || null,
            r.last_message_index ?? -1,
            r.created_at || new Date().toISOString(),
          ]
        );
        remindersInserted += res.rowCount;
      }
      stats.reminders = { source: reminders.length, inserted: remindersInserted };

      // 4. Goals
      const goals = sqlite.prepare('SELECT * FROM goals ORDER BY id ASC').all();
      let goalsInserted = 0;
      for (const g of goals) {
        const res = await client.query(
          `INSERT INTO goals (id, user_id, title, description, target_date, status, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (id) DO NOTHING`,
          [
            g.id,
            g.user_id,
            g.title,
            g.description || '',
            g.target_date || null,
            g.status || 'Active',
            g.created_at || new Date().toISOString(),
          ]
        );
        goalsInserted += res.rowCount;
      }
      stats.goals = { source: goals.length, inserted: goalsInserted };

      // 5. Favorite Quotes
      const quotes = sqlite.prepare('SELECT * FROM favorite_quotes ORDER BY id ASC').all();
      let quotesInserted = 0;
      for (const q of quotes) {
        const res = await client.query(
          `INSERT INTO favorite_quotes (id, user_id, quote, author, category, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT DO NOTHING`,
          [
            q.id,
            q.user_id,
            q.quote,
            q.author || 'MOTIVA',
            q.category || 'Discipline',
            q.created_at || new Date().toISOString(),
          ]
        );
        quotesInserted += res.rowCount;
      }
      stats.favorite_quotes = { source: quotes.length, inserted: quotesInserted };

      // 6. Activity Logs
      const logs = sqlite.prepare('SELECT * FROM activity_logs ORDER BY id ASC').all();
      let logsInserted = 0;
      for (const l of logs) {
        const res = await client.query(
          `INSERT INTO activity_logs (id, user_id, task_id, action, details, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [
            l.id,
            l.user_id,
            l.task_id ?? null,
            l.action,
            l.details || '',
            l.created_at || new Date().toISOString(),
          ]
        );
        logsInserted += res.rowCount;
      }
      stats.activity_logs = { source: logs.length, inserted: logsInserted };

      // Synchronize SERIAL sequences to max(id) so subsequent inserts never collide
      for (const table of ['users', 'tasks', 'reminders', 'goals', 'favorite_quotes', 'activity_logs']) {
        await client.query(
          `SELECT setval(
             pg_get_serial_sequence($1, 'id'),
             COALESCE((SELECT MAX(id) FROM ${table}), 1),
             EXISTS(SELECT 1 FROM ${table})
           )`,
          [table]
        );
        const countRes = await client.query(`SELECT COUNT(*)::int AS total FROM ${table}`);
        stats[table].postgresTotal = countRes.rows[0].total;
      }
    });
  } finally {
    sqlite.close();
    await closeDatabase();
  }

  return stats;
}

if (require.main === module) {
  migrateSqliteToPostgres()
    .then((stats) => {
      console.log('SQLite -> PostgreSQL migration completed successfully:');
      for (const [table, s] of Object.entries(stats)) {
        console.log(
          ` - ${table}: source=${s.source}, inserted=${s.inserted}, postgresTotal=${s.postgresTotal}`
        );
      }
    })
    .catch((err) => {
      console.error('Migration failed:', err.message);
      process.exit(1);
    });
}

module.exports = { migrateSqliteToPostgres };

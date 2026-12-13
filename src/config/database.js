const { Pool, types } = require('pg');

// Parse PostgreSQL TIMESTAMPTZ (OID 1184) and TIMESTAMP (OID 1114) as canonical ISO-8601 UTC strings
types.setTypeParser(1184, (val) => (val ? new Date(val).toISOString() : null));
types.setTypeParser(1114, (val) => (val ? new Date(`${val}Z`).toISOString() : null));
// Parse BIGINT COUNT/SUM (OID 20) safely into JS numbers when within safe integer range
types.setTypeParser(20, (val) => (val === null ? null : Number(val)));

let poolInstance = null;
let activeSchema = 'public';

function validateSchemaName(schema) {
  if (!schema || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(schema)) {
    throw new Error(`Invalid PostgreSQL schema name: ${schema}`);
  }
  return schema;
}

function shouldUseSsl(connectionString, explicitSsl) {
  if (explicitSsl === false || process.env.PGSSL === 'false') return false;
  if (explicitSsl === true || process.env.PGSSL === 'true') {
    return { rejectUnauthorized: false };
  }
  if (process.env.NODE_ENV === 'production') {
    return { rejectUnauthorized: false };
  }
  if (connectionString && /render\.com|sslmode=require/i.test(connectionString)) {
    return { rejectUnauthorized: false };
  }
  return false;
}

/**
 * Initialize PostgreSQL connection pool, schema tables, foreign keys, and indexes.
 * Options allow isolated schema injection during automated testing.
 */
async function initDatabase(options = {}) {
  const connectionString = options.connectionString || process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL environment variable is required to connect to PostgreSQL.'
    );
  }

  const schema = validateSchemaName(options.schema || process.env.PG_SCHEMA || 'public');
  activeSchema = schema;

  if (poolInstance) {
    try {
      await poolInstance.end();
    } catch (_) {
      // Ignore already closed pool
    }
    poolInstance = null;
  }

  const poolConfig = {
    connectionString,
    ssl: shouldUseSsl(connectionString, options.ssl),
    max: options.max || 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  };

  if (schema !== 'public') {
    poolConfig.options = `-c search_path=${schema},public`;
  }

  const pool = new Pool(poolConfig);

  pool.on('error', (err) => {
    console.error('[MOTIVA PostgreSQL Pool Error]:', err.message);
  });

  if (schema !== 'public') {
    await pool.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      avatar_color TEXT NOT NULL DEFAULT '#6366f1',
      bio TEXT NOT NULL DEFAULT '',
      timezone TEXT NOT NULL DEFAULT 'UTC',
      daily_goal INTEGER NOT NULL DEFAULT 3,
      notifications_enabled INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));

    CREATE TABLE IF NOT EXISTS tasks (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Personal',
      priority TEXT NOT NULL DEFAULT 'Medium',
      status TEXT NOT NULL DEFAULT 'Pending',
      start_date TEXT,
      due_date TEXT,
      reminder_at TIMESTAMPTZ,
      estimated_minutes INTEGER NOT NULL DEFAULT 30,
      personal_reason TEXT NOT NULL DEFAULT '',
      starter_action TEXT NOT NULL DEFAULT '',
      starter_completed INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      completed_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS reminders (
      id SERIAL PRIMARY KEY,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      scheduled_at TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      snoozed_until TIMESTAMPTZ,
      last_message_index INTEGER NOT NULL DEFAULT -1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS goals (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      target_date TEXT,
      status TEXT NOT NULL DEFAULT 'Active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS favorite_quotes (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      quote TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT 'MOTIVA',
      category TEXT NOT NULL DEFAULT 'Discipline',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(user_id, quote)
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS "sessions" (
      "sid" VARCHAR NOT NULL COLLATE "default" PRIMARY KEY,
      "sess" JSON NOT NULL,
      "expire" TIMESTAMP(6) NOT NULL
    );

    CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "sessions" ("expire");
    CREATE INDEX IF NOT EXISTS idx_tasks_user_id ON tasks(user_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_user_status ON tasks(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_tasks_user_due ON tasks(user_id, due_date);
    CREATE INDEX IF NOT EXISTS idx_tasks_user_completed ON tasks(user_id, completed_at);
    CREATE INDEX IF NOT EXISTS idx_reminders_user_status ON reminders(user_id, status, scheduled_at);
    CREATE INDEX IF NOT EXISTS idx_reminders_cron ON reminders(status, scheduled_at, snoozed_until);
    CREATE INDEX IF NOT EXISTS idx_reminders_task_id ON reminders(task_id);
    CREATE INDEX IF NOT EXISTS idx_goals_user_id ON goals(user_id);
    CREATE INDEX IF NOT EXISTS idx_favorite_quotes_user_id ON favorite_quotes(user_id);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_user_id ON activity_logs(user_id, created_at);
  `);

  poolInstance = pool;
  return pool;
}

function getDb() {
  if (!poolInstance) {
    throw new Error('Database pool has not been initialized. Call initDatabase() first.');
  }
  return poolInstance;
}

function getActiveSchema() {
  return activeSchema;
}

async function query(text, params = []) {
  return getDb().query(text, params);
}

/**
 * Execute an async callback inside a PostgreSQL transaction (BEGIN / COMMIT / ROLLBACK).
 */
async function withTransaction(fn) {
  const client = await getDb().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

async function closeDatabase() {
  if (poolInstance) {
    const closing = poolInstance;
    poolInstance = null;
    await closing.end();
  }
}

module.exports = {
  initDatabase,
  getDb,
  getActiveSchema,
  query,
  withTransaction,
  closeDatabase,
};

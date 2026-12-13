const fs = require('fs');
const path = require('path');
const session = require('express-session');
const Database = require('better-sqlite3');

/**
 * Persistent SQLite session store backed by better-sqlite3.
 * Automatically purges expired sessions on an unref'd interval.
 */
class SqliteSessionStore extends session.Store {
  constructor(options = {}) {
    super(options);
    const dbDir = options.dir || process.env.SESSION_DB_DIR || path.join(__dirname, '../../data');
    const dbFile = options.db || process.env.SESSION_DB_FILE || 'sessions.db';
    const isMemory = dbFile === ':memory:' || options.path === ':memory:';

    if (!isMemory && !fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }

    const fullPath = isMemory ? ':memory:' : path.join(dbDir, dbFile);
    this.db = new Database(fullPath);
    this.db.pragma('busy_timeout = 5000');
    if (!isMemory) {
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('synchronous = NORMAL');
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        sid TEXT PRIMARY KEY,
        sess TEXT NOT NULL,
        expired INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_expired ON sessions(expired);
    `);

    this.getStmt = this.db.prepare('SELECT sess FROM sessions WHERE sid = ? AND expired > ?');
    this.setStmt = this.db.prepare(
      'INSERT OR REPLACE INTO sessions (sid, sess, expired) VALUES (?, ?, ?)'
    );
    this.destroyStmt = this.db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.touchStmt = this.db.prepare('UPDATE sessions SET expired = ? WHERE sid = ?');
    this.cleanupStmt = this.db.prepare('DELETE FROM sessions WHERE expired <= ?');

    this.cleanupInterval = setInterval(() => {
      try {
        this.cleanupStmt.run(Date.now());
      } catch (_) {
        // Ignore cleanup errors during shutdown
      }
    }, 15 * 60 * 1000);
    if (this.cleanupInterval.unref) {
      this.cleanupInterval.unref();
    }
  }

  _getExpiredTimestamp(sess) {
    if (sess?.cookie?.expires) {
      const expMs = new Date(sess.cookie.expires).getTime();
      if (!Number.isNaN(expMs)) return expMs;
    }
    const maxAge = sess?.cookie?.originalMaxAge || sess?.cookie?.maxAge;
    const ttl = typeof maxAge === 'number' && maxAge > 0 ? maxAge : 24 * 60 * 60 * 1000;
    return Date.now() + ttl;
  }

  get(sid, cb) {
    try {
      const row = this.getStmt.get(sid, Date.now());
      if (!row) return cb(null, null);
      return cb(null, JSON.parse(row.sess));
    } catch (err) {
      return cb(err);
    }
  }

  set(sid, sess, cb) {
    try {
      const expired = this._getExpiredTimestamp(sess);
      this.setStmt.run(sid, JSON.stringify(sess), expired);
      return cb && cb(null);
    } catch (err) {
      return cb && cb(err);
    }
  }

  destroy(sid, cb) {
    try {
      this.destroyStmt.run(sid);
      return cb && cb(null);
    } catch (err) {
      return cb && cb(err);
    }
  }

  touch(sid, sess, cb) {
    try {
      const expired = this._getExpiredTimestamp(sess);
      this.touchStmt.run(expired, sid);
      return cb && cb(null);
    } catch (err) {
      return cb && cb(err);
    }
  }

  close() {
    clearInterval(this.cleanupInterval);
    try {
      this.db.close();
    } catch (_) {
      // Ignore already closed
    }
  }
}

module.exports = SqliteSessionStore;

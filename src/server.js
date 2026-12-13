require('dotenv').config();
const { createApp } = require('./app');
const { startReminderCron, stopReminderCron } = require('./services/reminderService');
const { closeDatabase } = require('./config/database');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

let server = null;
let appInstance = null;
let shuttingDown = false;

async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\nReceived ${signal}. Closing MOTIVA gracefully...`);
  stopReminderCron();

  const forceExitTimer = setTimeout(() => {
    console.error('[MOTIVA Shutdown] Timed out waiting for connections; forcing exit.');
    process.exit(1);
  }, 5000);
  if (forceExitTimer.unref) forceExitTimer.unref();

  if (appInstance?.locals?.sessionStore?.close) {
    try {
      appInstance.locals.sessionStore.close();
    } catch (_) {
      // Ignore session store timer cleanup errors
    }
  }

  if (server) {
    if (typeof server.closeIdleConnections === 'function') {
      server.closeIdleConnections();
    }
    server.close(async () => {
      clearTimeout(forceExitTimer);
      try {
        await closeDatabase();
      } catch (err) {
        console.error('[MOTIVA DB Close Error]:', err.message);
      }
      process.exit(0);
    });
  } else {
    clearTimeout(forceExitTimer);
    await closeDatabase();
    process.exit(0);
  }
}

async function startServer() {
  try {
    appInstance = await createApp();
    server = appInstance.listen(PORT, HOST, () => {
      console.log(`\n  MOTIVA – Your Personal Productivity Companion`);
      console.log(`  Listening on http://${HOST}:${PORT} (local: http://localhost:${PORT})`);
      console.log(`  Database: PostgreSQL connected`);
      console.log(`  Environment: ${process.env.NODE_ENV || 'development'}\n`);
      startReminderCron();
    });

    server.on('error', async (err) => {
      console.error('[MOTIVA Server Listen Error]:', err.message);
      await closeDatabase();
      process.exit(1);
    });
  } catch (err) {
    console.error('[MOTIVA Startup Error]:', err.message);
    await closeDatabase().catch(() => {});
    process.exit(1);
  }
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('[MOTIVA Unhandled Rejection]:', reason);
});

startServer();

const path = require('path');
const express = require('express');
const session = require('express-session');
const PgSessionStore = require('connect-pg-simple')(session);
const helmet = require('helmet');
const cookieParser = require('cookie-parser');

const { initDatabase, getDb, getActiveSchema } = require('./config/database');
const { sessionContextMiddleware, verifyCsrf } = require('./middleware/authMiddleware');

const authRoutes = require('./routes/authRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const taskRoutes = require('./routes/taskRoutes');
const reminderRoutes = require('./routes/reminderRoutes');

/**
 * Build and configure the Express application backed by PostgreSQL.
 * Options allow isolated schema injection during automated testing.
 */
async function createApp(options = {}) {
  const isProd = process.env.NODE_ENV === 'production';

  const envSecret = process.env.SESSION_SECRET;
  if (
    isProd &&
    (!envSecret ||
      envSecret.length < 32 ||
      envSecret.includes('replace_with') ||
      envSecret.includes('dev_session_secret'))
  ) {
    throw new Error(
      'FATAL: A strong SESSION_SECRET (32+ chars, non-default) must be set when NODE_ENV=production.'
    );
  }

  const pool = await initDatabase({
    connectionString: options.connectionString,
    schema: options.schema,
    ssl: options.ssl,
  });

  const app = express();

  if (isProd) {
    app.set('trust proxy', 1);
  }

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          scriptSrcAttr: ["'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
        },
      },
    })
  );

  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '../views'));

  app.use(express.urlencoded({ extended: true, limit: '100kb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // Serve static assets and locally installed Chart.js bundle
  app.use(express.static(path.join(__dirname, '../public')));
  app.use(
    '/vendor/chart.js',
    express.static(path.join(__dirname, '../node_modules/chart.js/dist'))
  );

  const sessionStore = new PgSessionStore({
    pool,
    schemaName: getActiveSchema(),
    tableName: 'sessions',
    createTableIfMissing: false, // Created explicitly by initDatabase()
    pruneSessionInterval: 15 * 60,
  });

  app.locals.sessionStore = sessionStore;

  // Health check endpoint (before session/CSRF so probes stay stateless)
  app.get('/health', async (_req, res) => {
    try {
      const dbRes = await getDb().query('SELECT 1 AS ok');
      const sessRes = await getDb().query('SELECT COUNT(*)::int AS count FROM sessions');
      if (!dbRes.rows[0]?.ok) {
        return res.status(503).json({ status: 'error', database: 'unavailable' });
      }
      return res.status(200).json({
        status: 'ok',
        service: 'MOTIVA',
        database: 'connected',
        sessions: 'connected',
        activeSessionRecords: sessRes.rows[0]?.count ?? 0,
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    } catch (_err) {
      return res.status(503).json({ status: 'error', database: 'unavailable' });
    }
  });

  const sessionSecret =
    envSecret || 'motiva_fallback_secret_please_set_env_in_production_2026';

  app.use(
    session({
      name: 'motiva.sid',
      store: sessionStore,
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: isProd,
        maxAge: 24 * 60 * 60 * 1000,
      },
    })
  );

  app.use(sessionContextMiddleware);
  app.use(verifyCsrf);

  // Routes
  app.use('/', authRoutes);
  app.use('/', dashboardRoutes);
  app.use('/', taskRoutes);
  app.use('/', reminderRoutes);

  // 404 Handler
  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ success: false, error: 'Endpoint not found.' });
    }
    return res.status(404).render('error', {
      title: 'Page Not Found – MOTIVA',
      statusCode: 404,
      message: "We couldn't find the page you were looking for.",
    });
  });

  // Global Error Handler
  app.use((err, req, res, _next) => {
    console.error('[MOTIVA Server Error]:', err);
    if (req.path.startsWith('/api/')) {
      return res.status(500).json({
        success: false,
        error: 'An unexpected error occurred on the server.',
      });
    }
    return res.status(500).render('error', {
      title: 'Something Went Wrong – MOTIVA',
      statusCode: 500,
      message: 'Something unexpected happened. Please refresh or return to your dashboard.',
    });
  });

  return app;
}

module.exports = { createApp };

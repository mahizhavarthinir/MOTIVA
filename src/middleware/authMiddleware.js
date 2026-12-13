const crypto = require('crypto');
const { getDb } = require('../config/database');
const { isValidTimeZone } = require('../services/analyticsService');

/**
 * Wrap async Express 4 route handlers so rejected Promises reach the error handler.
 */
function asyncHandler(fn) {
  return function wrappedHandler(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * Initialize flash message helper, CSRF token, and authenticated user from PostgreSQL.
 */
async function sessionContextMiddleware(req, res, next) {
  try {
    if (!req.session) {
      return next();
    }

    if (!req.session.csrfToken) {
      req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    }
    res.locals.csrfToken = req.session.csrfToken;

    // Flash messaging via session
    res.locals.flash = req.session.flash || null;
    delete req.session.flash;

    req.setFlash = (type, message) => {
      req.session.flash = { type, message };
    };

    // Attach authenticated user object safely (never expose password_hash)
    res.locals.currentUser = null;
    if (req.session.userId) {
      const db = getDb();
      const { rows } = await db.query(
        `SELECT id, name, email, avatar_color, bio, timezone, daily_goal, notifications_enabled, created_at
         FROM users WHERE id = $1`,
        [req.session.userId]
      );
      const user = rows[0];
      if (user) {
        req.user = user;
        res.locals.currentUser = user;
      } else {
        delete req.session.userId;
      }
    }

    // Track user's active timezone (cookie or user DB preference)
    const cookieTz = req.cookies?.motiva_tz;
    const preferredTz =
      (req.user && isValidTimeZone(req.user.timezone) && req.user.timezone !== 'UTC'
        ? req.user.timezone
        : null) ||
      (isValidTimeZone(cookieTz) ? cookieTz : null) ||
      (req.user && isValidTimeZone(req.user.timezone) ? req.user.timezone : 'UTC');

    req.userTimeZone = preferredTz;
    res.locals.userTimeZone = preferredTz;
    res.locals.currentPath = req.path;

    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Verify CSRF token on state-changing HTTP methods.
 */
function verifyCsrf(req, res, next) {
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (safeMethods.includes(req.method)) {
    return next();
  }

  const sessionToken = req.session?.csrfToken;
  const submittedToken =
    (req.body && req.body._csrf) ||
    req.get('x-csrf-token') ||
    req.get('csrf-token');

  if (!sessionToken || !submittedToken || typeof submittedToken !== 'string') {
    return handleCsrfFailure(req, res);
  }

  const a = Buffer.from(sessionToken, 'utf8');
  const b = Buffer.from(submittedToken, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return handleCsrfFailure(req, res);
  }

  return next();
}

/**
 * Extract a safe same-origin relative redirect path from Referer header.
 */
function getSafeRedirectPath(req, fallback = '/dashboard') {
  const referer = req.get('referer');
  if (!referer) return fallback;
  try {
    const host = req.get('host');
    const parsed = new URL(referer, `http://${host || 'localhost'}`);
    if (host && parsed.host !== host) {
      return fallback;
    }
    const pathWithQuery = `${parsed.pathname}${parsed.search}`;
    if (/^\/(?!\/)/.test(pathWithQuery)) {
      return pathWithQuery;
    }
  } catch (_) {
    // Ignore malformed Referer
  }
  return fallback;
}

function handleCsrfFailure(req, res) {
  const wantsJson =
    req.xhr ||
    (req.headers.accept && req.headers.accept.includes('application/json')) ||
    req.path.startsWith('/api/');

  if (wantsJson) {
    return res.status(403).json({
      success: false,
      error: 'Invalid or expired security token. Please refresh the page and try again.',
    });
  }

  if (req.setFlash) {
    req.setFlash('error', 'Your form session expired. Please try submitting again.');
  }
  const safePath = getSafeRedirectPath(req, null);
  if (safePath) {
    return res.redirect(safePath);
  }
  return res.status(403).render('error', {
    title: 'Security Check Failed',
    statusCode: 403,
    message: 'Invalid or expired security token. Please go back, refresh the page, and try again.',
  });
}

/**
 * Protect routes that require an authenticated user.
 */
function requireAuth(req, res, next) {
  if (!req.user) {
    const wantsJson =
      req.xhr ||
      (req.headers.accept && req.headers.accept.includes('application/json')) ||
      req.path.startsWith('/api/');

    if (wantsJson) {
      return res.status(401).json({ success: false, error: 'Authentication required.' });
    }
    if (req.setFlash) {
      req.setFlash('info', 'Please sign in to access your MOTIVA workspace.');
    }
    return res.redirect('/login');
  }
  return next();
}

/**
 * Redirect logged-in users away from auth pages (/login, /register).
 */
function redirectIfAuthenticated(req, res, next) {
  if (req.user) {
    return res.redirect('/dashboard');
  }
  return next();
}

module.exports = {
  asyncHandler,
  sessionContextMiddleware,
  verifyCsrf,
  requireAuth,
  redirectIfAuthenticated,
  getSafeRedirectPath,
};

const bcrypt = require('bcryptjs');
const { validationResult } = require('express-validator');
const { getDb } = require('../config/database');
const { isValidTimeZone } = require('../services/analyticsService');

const AVATAR_COLORS = ['#6366f1', '#7c3aed', '#2563eb', '#0d9488', '#db2777', '#d97706'];

function showLanding(req, res) {
  if (req.user) {
    return res.redirect('/dashboard');
  }
  return res.render('landing', {
    title: 'MOTIVA – Small Steps. Strong Mind. Big Achievements.',
  });
}

function showRegister(req, res) {
  return res.render('auth/register', {
    title: 'Create Account – MOTIVA',
    errors: [],
    formData: {},
  });
}

async function handleRegister(req, res) {
  const errors = validationResult(req);
  const { name, email, password, timezone } = req.body;
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanName = (name || '').trim();

  if (!errors.isEmpty()) {
    return res.status(400).render('auth/register', {
      title: 'Create Account – MOTIVA',
      errors: errors.array(),
      formData: { name: cleanName, email: cleanEmail },
    });
  }

  const db = getDb();
  const existingRes = await db.query('SELECT id FROM users WHERE LOWER(email) = $1', [cleanEmail]);
  if (existingRes.rows.length > 0) {
    return res.status(409).render('auth/register', {
      title: 'Create Account – MOTIVA',
      errors: [{ msg: 'An account with this email address already exists. Try signing in instead.' }],
      formData: { name: cleanName, email: cleanEmail },
    });
  }

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const safeTz = isValidTimeZone(timezone) ? timezone : 'UTC';
    const randomColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

    const insertRes = await db.query(
      `INSERT INTO users (name, email, password_hash, avatar_color, timezone)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [cleanName, cleanEmail, passwordHash, randomColor, safeTz]
    );

    const newUserId = Number(insertRes.rows[0].id);

    await db.query(
      `INSERT INTO activity_logs (user_id, action, details)
       VALUES ($1, 'account_created', 'Joined MOTIVA')`,
      [newUserId]
    );

    const csrfToken = req.session.csrfToken;
    return req.session.regenerate((err) => {
      if (err) {
        return res.status(500).render('auth/register', {
          title: 'Create Account – MOTIVA',
          errors: [{ msg: 'Unable to initialize your session. Please try logging in.' }],
          formData: { name: cleanName, email: cleanEmail },
        });
      }
      req.session.userId = newUserId;
      req.session.csrfToken = csrfToken;
      req.session.flash = {
        type: 'success',
        message: `Welcome to MOTIVA, ${cleanName}! Start by adding your first task and 2-minute action.`,
      };
      return res.redirect('/dashboard');
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).render('auth/register', {
        title: 'Create Account – MOTIVA',
        errors: [{ msg: 'An account with this email address already exists. Try signing in instead.' }],
        formData: { name: cleanName, email: cleanEmail },
      });
    }
    console.error('[MOTIVA Auth Register Error]:', err);
    return res.status(500).render('auth/register', {
      title: 'Create Account – MOTIVA',
      errors: [{ msg: 'Something went wrong while creating your account. Please try again.' }],
      formData: { name: cleanName, email: cleanEmail },
    });
  }
}

function showLogin(req, res) {
  return res.render('auth/login', {
    title: 'Sign In – MOTIVA',
    errors: [],
    formData: {},
  });
}

async function handleLogin(req, res) {
  const errors = validationResult(req);
  const { email, password, rememberMe, timezone } = req.body;
  const cleanEmail = (email || '').trim().toLowerCase();

  if (!errors.isEmpty()) {
    return res.status(400).render('auth/login', {
      title: 'Sign In – MOTIVA',
      errors: errors.array(),
      formData: { email: cleanEmail, rememberMe: Boolean(rememberMe) },
    });
  }

  const db = getDb();
  const { rows } = await db.query('SELECT * FROM users WHERE LOWER(email) = $1', [cleanEmail]);
  const user = rows[0];

  if (!user) {
    return res.status(401).render('auth/login', {
      title: 'Sign In – MOTIVA',
      errors: [{ msg: 'Invalid email or password. Please check your credentials and try again.' }],
      formData: { email: cleanEmail, rememberMe: Boolean(rememberMe) },
    });
  }

  const isMatch = await bcrypt.compare(password, user.password_hash);
  if (!isMatch) {
    return res.status(401).render('auth/login', {
      title: 'Sign In – MOTIVA',
      errors: [{ msg: 'Invalid email or password. Please check your credentials and try again.' }],
      formData: { email: cleanEmail, rememberMe: Boolean(rememberMe) },
    });
  }

  if (isValidTimeZone(timezone) && user.timezone === 'UTC') {
    await db.query('UPDATE users SET timezone = $1 WHERE id = $2', [timezone, user.id]);
  }

  const csrfToken = req.session.csrfToken;
  return req.session.regenerate((err) => {
    if (err) {
      return res.status(500).render('auth/login', {
        title: 'Sign In – MOTIVA',
        errors: [{ msg: 'Unable to sign in right now. Please try again.' }],
        formData: { email: cleanEmail },
      });
    }
    req.session.userId = Number(user.id);
    req.session.csrfToken = csrfToken;

    if (rememberMe === 'on' || rememberMe === 'true' || rememberMe === true) {
      req.session.cookie.maxAge = 30 * 24 * 60 * 60 * 1000;
    } else {
      req.session.cookie.expires = false;
      req.session.cookie.maxAge = null;
    }

    req.session.flash = {
      type: 'success',
      message: `Welcome back, ${user.name}!`,
    };
    return res.redirect('/dashboard');
  });
}

function handleLogout(req, res) {
  if (!req.session) {
    return res.redirect('/login');
  }
  return req.session.destroy((err) => {
    if (err) {
      console.error('[MOTIVA Logout Error]:', err);
    }
    res.clearCookie('motiva.sid');
    return res.redirect('/login');
  });
}

async function showProfile(req, res) {
  const db = getDb();
  const [statsRes, goalsRes] = await Promise.all([
    db.query(
      `SELECT
         COUNT(*)::int AS "totalTasks",
         COALESCE(SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END), 0)::int AS "completedTasks",
         COALESCE(SUM(CASE WHEN starter_completed = 1 THEN 1 ELSE 0 END), 0)::int AS "startersDone"
       FROM tasks WHERE user_id = $1`,
      [req.user.id]
    ),
    db.query('SELECT COUNT(*)::int AS count FROM goals WHERE user_id = $1', [req.user.id]),
  ]);

  const stats = statsRes.rows[0] || {};
  const goalsCount = goalsRes.rows[0] || {};

  return res.render('profile/index', {
    title: 'My Profile – MOTIVA',
    stats: {
      totalTasks: Number(stats.totalTasks || 0),
      completedTasks: Number(stats.completedTasks || 0),
      startersDone: Number(stats.startersDone || 0),
      goalsCount: Number(goalsCount.count || 0),
    },
    avatarColors: AVATAR_COLORS,
    errors: [],
  });
}

async function updateProfile(req, res) {
  const errors = validationResult(req);
  const { name, bio, avatar_color } = req.body;
  const db = getDb();

  if (!errors.isEmpty()) {
    req.setFlash('error', errors.array()[0].msg);
    return res.redirect('/profile');
  }

  const cleanName = (name || '').trim();
  const cleanBio = (bio || '').trim().slice(0, 300);
  const safeColor = AVATAR_COLORS.includes(avatar_color) ? avatar_color : req.user.avatar_color;

  await db.query('UPDATE users SET name = $1, bio = $2, avatar_color = $3 WHERE id = $4', [
    cleanName,
    cleanBio,
    safeColor,
    req.user.id,
  ]);

  await db.query(
    `INSERT INTO activity_logs (user_id, action, details)
     VALUES ($1, 'profile_updated', 'Updated profile details')`,
    [req.user.id]
  );

  req.setFlash('success', 'Your profile has been updated.');
  return res.redirect('/profile');
}

function showSettings(req, res) {
  return res.render('profile/settings', {
    title: 'Settings – MOTIVA',
    commonTimezones: [
      'UTC',
      'Asia/Kolkata',
      'America/New_York',
      'America/Chicago',
      'America/Los_Angeles',
      'Europe/London',
      'Europe/Berlin',
      'Asia/Tokyo',
      'Asia/Singapore',
      'Australia/Sydney',
    ],
  });
}

async function updateSettings(req, res) {
  const { timezone, daily_goal, notifications_enabled } = req.body;
  const db = getDb();

  const safeTz = isValidTimeZone(timezone) ? timezone : req.user.timezone || 'UTC';
  const parsedGoal = Math.min(20, Math.max(1, parseInt(daily_goal, 10) || 3));
  const notifFlag = notifications_enabled === 'on' || notifications_enabled === '1' ? 1 : 0;

  await db.query(
    'UPDATE users SET timezone = $1, daily_goal = $2, notifications_enabled = $3 WHERE id = $4',
    [safeTz, parsedGoal, notifFlag, req.user.id]
  );

  req.setFlash('success', 'Settings saved successfully.');
  return res.redirect('/settings');
}

async function updatePassword(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    req.setFlash('error', errors.array()[0].msg);
    return res.redirect('/settings');
  }

  const { current_password, new_password } = req.body;
  const db = getDb();
  const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  const userRow = rows[0];

  const isMatch = await bcrypt.compare(current_password, userRow.password_hash);
  if (!isMatch) {
    req.setFlash('error', 'Current password is incorrect.');
    return res.redirect('/settings');
  }

  const newHash = await bcrypt.hash(new_password, 12);
  await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [newHash, req.user.id]);

  await db.query(
    `INSERT INTO activity_logs (user_id, action, details)
     VALUES ($1, 'password_changed', 'Updated account password')`,
    [req.user.id]
  );

  req.setFlash('success', 'Password updated securely.');
  return res.redirect('/settings');
}

async function syncTimezoneApi(req, res) {
  const { timezone } = req.body;
  if (!isValidTimeZone(timezone)) {
    return res.status(400).json({ success: false, error: 'Invalid timezone' });
  }
  const db = getDb();
  if (req.user && req.user.timezone === 'UTC') {
    await db.query('UPDATE users SET timezone = $1 WHERE id = $2', [timezone, req.user.id]);
  }
  return res.json({ success: true, timezone });
}

module.exports = {
  showLanding,
  showRegister,
  handleRegister,
  showLogin,
  handleLogin,
  handleLogout,
  showProfile,
  updateProfile,
  showSettings,
  updateSettings,
  updatePassword,
  syncTimezoneApi,
};

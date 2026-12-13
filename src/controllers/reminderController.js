const { getDb } = require('../config/database');
const {
  getUserReminders,
  snoozeReminder,
  updateReminderStatus,
  rescheduleReminder,
  normalizeDateTimeIso,
} = require('../services/reminderService');

function wantsJsonResponse(req) {
  return (
    req.xhr ||
    (req.headers.accept && req.headers.accept.includes('application/json')) ||
    req.path.startsWith('/api/')
  );
}

async function getRemindersApi(req, res) {
  const db = getDb();
  const data = await getUserReminders(db, req.user.id);
  return res.json({
    success: true,
    active: data.active,
    upcoming: data.upcoming,
    notificationsEnabled: Boolean(req.user.notifications_enabled),
  });
}

async function handleSnooze(req, res) {
  const db = getDb();
  const reminderId = parseInt(req.params.id, 10);
  const minutes = parseInt(req.body.minutes, 10) || 15;

  const result = await snoozeReminder(db, req.user.id, reminderId, minutes);
  if (!result) {
    if (wantsJsonResponse(req)) {
      return res
        .status(404)
        .json({ success: false, error: 'Reminder not found or invalid snooze interval.' });
    }
    req.setFlash('error', 'Could not snooze that reminder.');
    return res.redirect('/dashboard');
  }

  await db.query(
    `INSERT INTO activity_logs (user_id, action, details)
     VALUES ($1, 'reminder_snoozed', $2)`,
    [req.user.id, `Snoozed reminder for ${minutes} minutes`]
  );

  if (wantsJsonResponse(req)) {
    return res.json({ success: true, ...result });
  }
  req.setFlash('info', `Reminder snoozed gently for ${minutes} minutes.`);
  return res.redirect('/dashboard');
}

async function handleDismiss(req, res) {
  const db = getDb();
  const reminderId = parseInt(req.params.id, 10);
  const ok = await updateReminderStatus(db, req.user.id, reminderId, 'dismissed');

  if (!ok) {
    if (wantsJsonResponse(req)) {
      return res.status(404).json({ success: false, error: 'Reminder not found.' });
    }
    req.setFlash('error', 'Reminder not found.');
    return res.redirect('/dashboard');
  }

  if (wantsJsonResponse(req)) {
    return res.json({ success: true });
  }
  req.setFlash('info', 'Reminder dismissed.');
  return res.redirect('/dashboard');
}

async function handleComplete(req, res) {
  const db = getDb();
  const reminderId = parseInt(req.params.id, 10);
  const ok = await updateReminderStatus(db, req.user.id, reminderId, 'completed');

  if (!ok) {
    if (wantsJsonResponse(req)) {
      return res.status(404).json({ success: false, error: 'Reminder not found.' });
    }
    req.setFlash('error', 'Reminder not found.');
    return res.redirect('/dashboard');
  }

  await db.query(
    `INSERT INTO activity_logs (user_id, action, details)
     VALUES ($1, 'reminder_completed', 'Marked reminder as completed')`,
    [req.user.id]
  );

  if (wantsJsonResponse(req)) {
    return res.json({ success: true });
  }
  req.setFlash('success', 'Reminder marked as completed.');
  return res.redirect('/dashboard');
}

async function handleReschedule(req, res) {
  const db = getDb();
  const reminderId = parseInt(req.params.id, 10);
  const { scheduled_at, tz_offset } = req.body;

  let isoTarget = null;
  if (scheduled_at && !/[zZ]$|[+-]\d{2}:\d{2}$/.test(scheduled_at.trim())) {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(
      scheduled_at.trim()
    );
    if (match) {
      const [, y, m, d, hh, mm, ss] = match;
      const utcMs = Date.UTC(
        Number(y),
        Number(m) - 1,
        Number(d),
        Number(hh),
        Number(mm),
        Number(ss || 0)
      );
      const offsetMin = Number.isFinite(Number(tz_offset)) ? Number(tz_offset) : 0;
      isoTarget = new Date(utcMs + offsetMin * 60 * 1000).toISOString();
    } else {
      isoTarget = normalizeDateTimeIso(scheduled_at);
    }
  } else {
    isoTarget = normalizeDateTimeIso(scheduled_at);
  }

  const result = isoTarget ? await rescheduleReminder(db, req.user.id, reminderId, isoTarget) : null;
  if (!result) {
    if (wantsJsonResponse(req)) {
      return res
        .status(400)
        .json({ success: false, error: 'Invalid reminder date/time or reminder not found.' });
    }
    req.setFlash('error', 'Please provide a valid future date and time.');
    return res.redirect('/dashboard');
  }

  if (wantsJsonResponse(req)) {
    return res.json({ success: true, ...result });
  }
  req.setFlash('success', 'Reminder rescheduled.');
  return res.redirect('/dashboard');
}

module.exports = {
  getRemindersApi,
  handleSnooze,
  handleDismiss,
  handleComplete,
  handleReschedule,
};

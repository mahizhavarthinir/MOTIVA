const cron = require('node-cron');
const { getDb, withTransaction } = require('../config/database');
const { generateFutureSelfMessage } = require('./motivationService');

let cronTask = null;

/**
 * Normalize a datetime string into a valid ISO UTC string, or return null.
 */
function normalizeDateTimeIso(value) {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

/**
 * Sync reminder record whenever a task is created, updated, or completed.
 * Prevents duplicate active or dismissed reminders for the same task.
 */
async function syncTaskReminder(db, task) {
  if (!task || !task.id) return;

  if (task.status === 'Completed' || !task.reminder_at) {
    await db.query(
      `UPDATE reminders
       SET status = 'completed'
       WHERE task_id = $1 AND user_id = $2 AND status IN ('pending', 'snoozed', 'triggered')`,
      [task.id, task.user_id]
    );
    return;
  }

  const normalizedIso = normalizeDateTimeIso(task.reminder_at);
  if (!normalizedIso) return;

  const { rows } = await db.query(
    `SELECT id, scheduled_at, status FROM reminders
     WHERE task_id = $1 AND user_id = $2
     ORDER BY id DESC LIMIT 1`,
    [task.id, task.user_id]
  );
  const existing = rows[0];

  if (existing) {
    const isFutureCompleted =
      existing.status === 'completed' && normalizedIso > new Date().toISOString();
    if (existing.scheduled_at !== normalizedIso || isFutureCompleted) {
      await db.query(
        `UPDATE reminders
         SET scheduled_at = $1, status = 'pending', snoozed_until = NULL
         WHERE id = $2`,
        [normalizedIso, existing.id]
      );
    }
  } else {
    await db.query(
      `INSERT INTO reminders (task_id, user_id, scheduled_at, status)
       VALUES ($1, $2, $3, 'pending')`,
      [task.id, task.user_id, normalizedIso]
    );
  }
}

/**
 * Mark due pending/snoozed reminders as 'triggered' inside a PostgreSQL transaction
 * using FOR UPDATE OF r SKIP LOCKED so concurrent requests never double-trigger.
 */
async function processDueReminders(_db = getDb(), nowDate = new Date()) {
  const nowIso = nowDate.toISOString();

  return withTransaction(async (client) => {
    const { rows: dueRows } = await client.query(
      `SELECT r.id, r.task_id, r.user_id, r.last_message_index,
              t.title, t.category, t.priority, t.personal_reason, t.starter_action, t.status AS task_status
       FROM reminders r
       JOIN tasks t ON t.id = r.task_id
       WHERE t.status != 'Completed'
         AND (
           (r.status = 'pending' AND r.scheduled_at <= $1)
           OR (r.status = 'snoozed' AND r.snoozed_until IS NOT NULL AND r.snoozed_until <= $1)
         )
       FOR UPDATE OF r SKIP LOCKED`,
      [nowIso]
    );

    if (dueRows.length === 0) return [];

    const triggered = [];
    for (const row of dueRows) {
      const msg = generateFutureSelfMessage(row, row.last_message_index, true);
      await client.query(
        `UPDATE reminders
         SET status = 'triggered', snoozed_until = NULL, last_message_index = $1
         WHERE id = $2`,
        [msg.messageIndex, row.id]
      );
      triggered.push({ ...row, futureSelfMessage: msg });
    }

    return triggered;
  });
}

/**
 * Get active/due reminders (for Future-Self Motivation Cards) and upcoming reminders for a user.
 */
async function getUserReminders(db, userId, nowDate = new Date()) {
  await processDueReminders(db, nowDate);
  const nowIso = nowDate.toISOString();

  const { rows: activeRows } = await db.query(
    `SELECT r.*, t.title, t.description, t.category, t.priority, t.status AS task_status,
            t.due_date, t.personal_reason, t.starter_action, t.estimated_minutes, t.starter_completed
     FROM reminders r
     JOIN tasks t ON t.id = r.task_id
     WHERE r.user_id = $1
       AND t.status != 'Completed'
       AND (
         r.status = 'triggered'
         OR (r.status = 'pending' AND r.scheduled_at <= $2)
         OR (r.status = 'snoozed' AND r.snoozed_until IS NOT NULL AND r.snoozed_until <= $2)
       )
     ORDER BY r.scheduled_at ASC`,
    [userId, nowIso]
  );

  const active = activeRows.map((row) => {
    const isOverdue = row.scheduled_at < nowIso;
    const futureMessage = generateFutureSelfMessage(row, row.last_message_index, isOverdue);
    return {
      ...row,
      isOverdue,
      futureMessage,
    };
  });

  const { rows: upcomingRows } = await db.query(
    `SELECT r.*, t.title, t.category, t.priority, t.status AS task_status,
            t.due_date, t.personal_reason, t.starter_action
     FROM reminders r
     JOIN tasks t ON t.id = r.task_id
     WHERE r.user_id = $1
       AND t.status != 'Completed'
       AND (
         (r.status = 'pending' AND r.scheduled_at > $2)
         OR (r.status = 'snoozed' AND r.snoozed_until IS NOT NULL AND r.snoozed_until > $2)
       )
     ORDER BY COALESCE(r.snoozed_until, r.scheduled_at) ASC
     LIMIT 20`,
    [userId, nowIso]
  );

  return { active, upcoming: upcomingRows };
}

async function snoozeReminder(db, userId, reminderId, minutes) {
  const allowedMinutes = Number(minutes);
  if (
    !Number.isInteger(reminderId) ||
    reminderId <= 0 ||
    !Number.isFinite(allowedMinutes) ||
    allowedMinutes < 1 ||
    allowedMinutes > 1440
  ) {
    return null;
  }

  const { rows } = await db.query(
    'SELECT id, task_id FROM reminders WHERE id = $1 AND user_id = $2',
    [reminderId, userId]
  );
  const reminder = rows[0];
  if (!reminder) return null;

  const targetDate = new Date(Date.now() + allowedMinutes * 60 * 1000).toISOString();
  const nowIso = new Date().toISOString();

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE reminders
       SET status = 'snoozed', snoozed_until = $1, scheduled_at = $1
       WHERE id = $2 AND user_id = $3`,
      [targetDate, reminderId, userId]
    );
    await client.query(
      'UPDATE tasks SET reminder_at = $1, updated_at = $2 WHERE id = $3 AND user_id = $4',
      [targetDate, nowIso, reminder.task_id, userId]
    );
  });

  return { id: reminderId, snoozedUntil: targetDate };
}

async function updateReminderStatus(db, userId, reminderId, newStatus) {
  const valid = ['dismissed', 'completed'];
  if (!Number.isInteger(reminderId) || reminderId <= 0 || !valid.includes(newStatus)) {
    return false;
  }

  const result = await db.query(
    'UPDATE reminders SET status = $1 WHERE id = $2 AND user_id = $3',
    [newStatus, reminderId, userId]
  );
  return result.rowCount > 0;
}

async function rescheduleReminder(db, userId, reminderId, newDateTimeIso) {
  const normalized = normalizeDateTimeIso(newDateTimeIso);
  if (!Number.isInteger(reminderId) || reminderId <= 0 || !normalized) return null;

  const { rows } = await db.query(
    'SELECT id, task_id FROM reminders WHERE id = $1 AND user_id = $2',
    [reminderId, userId]
  );
  const reminder = rows[0];
  if (!reminder) return null;

  const nowIso = new Date().toISOString();
  await withTransaction(async (client) => {
    await client.query(
      `UPDATE reminders
       SET scheduled_at = $1, status = 'pending', snoozed_until = NULL
       WHERE id = $2 AND user_id = $3`,
      [normalized, reminderId, userId]
    );
    await client.query(
      'UPDATE tasks SET reminder_at = $1, updated_at = $2 WHERE id = $3 AND user_id = $4',
      [normalized, nowIso, reminder.task_id, userId]
    );
  });

  return { id: reminderId, scheduledAt: normalized };
}

function startReminderCron() {
  if (cronTask) return cronTask;
  cronTask = cron.schedule('* * * * *', async () => {
    try {
      await processDueReminders(getDb(), new Date());
    } catch (err) {
      console.error('[MOTIVA Reminder Cron] Error processing due reminders:', err.message);
    }
  });
  return cronTask;
}

function stopReminderCron() {
  if (cronTask) {
    cronTask.stop();
    cronTask = null;
  }
}

module.exports = {
  normalizeDateTimeIso,
  syncTaskReminder,
  processDueReminders,
  getUserReminders,
  snoozeReminder,
  updateReminderStatus,
  rescheduleReminder,
  startReminderCron,
  stopReminderCron,
};

const { validationResult } = require('express-validator');
const { getDb } = require('../config/database');
const { formatLocalDate } = require('../services/analyticsService');
const { syncTaskReminder, normalizeDateTimeIso } = require('../services/reminderService');
const { getSafeRedirectPath } = require('../middleware/authMiddleware');

const CATEGORIES = ['Personal', 'Education', 'Work', 'Projects', 'Health', 'Other'];
const PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'];
const STATUSES = ['Pending', 'In Progress', 'Completed'];

function normalizeDateOnly(value) {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Convert client reminder input (either ISO string or local YYYY-MM-DDTHH:mm + tzOffsetMinutes)
 * into a canonical UTC ISO timestamp string.
 */
function parseReminderInput(reminderAt, tzOffsetMinutes) {
  if (!reminderAt || typeof reminderAt !== 'string' || !reminderAt.trim()) return null;
  const raw = reminderAt.trim();
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(raw)) {
    return normalizeDateTimeIso(raw);
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
  if (!match) {
    return normalizeDateTimeIso(raw);
  }
  const [, y, m, d, hh, mm, ss] = match;
  const utcMs = Date.UTC(
    Number(y),
    Number(m) - 1,
    Number(d),
    Number(hh),
    Number(mm),
    Number(ss || 0)
  );
  const offsetMin = Number.isFinite(Number(tzOffsetMinutes)) ? Number(tzOffsetMinutes) : 0;
  return new Date(utcMs + offsetMin * 60 * 1000).toISOString();
}

async function buildFilteredTasks(db, userId, query, todayYmd, fixedScope = null) {
  const where = ['user_id = $1'];
  const params = [userId];
  const pushParam = (val) => {
    params.push(val);
    return `$${params.length}`;
  };

  const category = query.category && CATEGORIES.includes(query.category) ? query.category : '';
  const priority = query.priority && PRIORITIES.includes(query.priority) ? query.priority : '';
  const status = query.status && STATUSES.includes(query.status) ? query.status : '';
  const dueFilter = fixedScope || query.due || 'all';
  const search = (query.q || '').trim();
  const sort = query.sort || 'newest';

  if (category) {
    where.push(`category = ${pushParam(category)}`);
  }
  if (priority) {
    where.push(`priority = ${pushParam(priority)}`);
  }
  if (status) {
    where.push(`status = ${pushParam(status)}`);
  }
  if (search) {
    const escaped = search.replace(/[\\%_]/g, '\\$&');
    const pSearch = pushParam(`%${escaped}%`);
    where.push(`(title ILIKE ${pSearch} ESCAPE '\\' OR description ILIKE ${pSearch} ESCAPE '\\')`);
  }

  if (dueFilter === 'today') {
    const pToday = pushParam(todayYmd);
    where.push(`(due_date = ${pToday} OR (start_date = ${pToday} AND status != 'Completed'))`);
  } else if (dueFilter === 'upcoming') {
    const pToday = pushParam(todayYmd);
    where.push(`due_date IS NOT NULL AND due_date > ${pToday} AND status != 'Completed'`);
  } else if (dueFilter === 'overdue') {
    const pToday = pushParam(todayYmd);
    where.push(`due_date IS NOT NULL AND due_date < ${pToday} AND status != 'Completed'`);
  } else if (dueFilter === 'completed') {
    where.push("status = 'Completed'");
  } else if (dueFilter === 'pending') {
    where.push("status = 'Pending'");
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(dueFilter)) {
    where.push(`due_date = ${pushParam(dueFilter)}`);
  }

  let orderBy = 'created_at DESC, id DESC';
  if (sort === 'oldest') {
    orderBy = 'created_at ASC, id ASC';
  } else if (sort === 'highest_priority') {
    orderBy = `CASE priority
      WHEN 'Urgent' THEN 1
      WHEN 'High' THEN 2
      WHEN 'Medium' THEN 3
      ELSE 4 END ASC, COALESCE(due_date, '9999-12-31') ASC, id DESC`;
  } else if (sort === 'nearest_deadline') {
    orderBy = "CASE WHEN due_date IS NULL THEN 1 ELSE 0 END ASC, due_date ASC, id DESC";
  }

  const sql = `SELECT * FROM tasks WHERE ${where.join(' AND ')} ORDER BY ${orderBy}`;
  const { rows: tasks } = await db.query(sql, params);

  return {
    tasks,
    filters: {
      category,
      priority,
      status,
      due: dueFilter,
      q: search,
      sort,
    },
  };
}

async function listTasks(req, res) {
  const db = getDb();
  const todayYmd = formatLocalDate(new Date(), req.userTimeZone);
  const { tasks, filters } = await buildFilteredTasks(db, req.user.id, req.query, todayYmd);

  return res.render('tasks/index', {
    title: 'My Tasks – MOTIVA',
    pageHeading: 'My Tasks',
    pageSubtitle: 'Organize your priorities with purpose and calm two-minute starters.',
    viewScope: 'all',
    tasks,
    filters,
    todayYmd,
    categories: CATEGORIES,
    priorities: PRIORITIES,
    statuses: STATUSES,
  });
}

async function listTodayTasks(req, res) {
  const db = getDb();
  const todayYmd = formatLocalDate(new Date(), req.userTimeZone);
  const { tasks, filters } = await buildFilteredTasks(db, req.user.id, req.query, todayYmd, 'today');

  return res.render('tasks/index', {
    title: "Today's Tasks – MOTIVA",
    pageHeading: "Today's Tasks",
    pageSubtitle: 'Focus on what matters today—one gentle step at a time.',
    viewScope: 'today',
    tasks,
    filters,
    todayYmd,
    categories: CATEGORIES,
    priorities: PRIORITIES,
    statuses: STATUSES,
  });
}

async function listUpcomingTasks(req, res) {
  const db = getDb();
  const todayYmd = formatLocalDate(new Date(), req.userTimeZone);
  const { tasks, filters } = await buildFilteredTasks(
    db,
    req.user.id,
    req.query,
    todayYmd,
    'upcoming'
  );

  return res.render('tasks/index', {
    title: 'Upcoming Tasks – MOTIVA',
    pageHeading: 'Upcoming Tasks',
    pageSubtitle: 'Plan ahead calmly with scheduled deadlines and reminders.',
    viewScope: 'upcoming',
    tasks,
    filters,
    todayYmd,
    categories: CATEGORIES,
    priorities: PRIORITIES,
    statuses: STATUSES,
  });
}

async function listCompletedTasks(req, res) {
  const db = getDb();
  const todayYmd = formatLocalDate(new Date(), req.userTimeZone);
  const { tasks, filters } = await buildFilteredTasks(
    db,
    req.user.id,
    req.query,
    todayYmd,
    'completed'
  );

  return res.render('tasks/index', {
    title: 'Completed Tasks – MOTIVA',
    pageHeading: 'Completed Tasks',
    pageSubtitle: 'Celebrate every finished step—each one proves your consistency.',
    viewScope: 'completed',
    tasks,
    filters,
    todayYmd,
    categories: CATEGORIES,
    priorities: PRIORITIES,
    statuses: STATUSES,
  });
}

function showNewTaskForm(req, res) {
  const todayYmd = formatLocalDate(new Date(), req.userTimeZone);
  return res.render('tasks/form', {
    title: 'Create New Task – MOTIVA',
    mode: 'create',
    task: {
      category: 'Personal',
      priority: 'Medium',
      status: 'Pending',
      start_date: todayYmd,
      due_date: todayYmd,
      estimated_minutes: 30,
    },
    errors: [],
    categories: CATEGORIES,
    priorities: PRIORITIES,
    statuses: STATUSES,
  });
}

async function showEditTaskForm(req, res) {
  const db = getDb();
  const taskId = parseInt(req.params.id, 10);
  if (!Number.isInteger(taskId) || taskId <= 0) {
    req.setFlash('error', 'Task not found or you do not have access to it.');
    return res.redirect('/tasks');
  }

  const { rows } = await db.query('SELECT * FROM tasks WHERE id = $1 AND user_id = $2', [
    taskId,
    req.user.id,
  ]);
  const task = rows[0];

  if (!task) {
    req.setFlash('error', 'Task not found or you do not have access to it.');
    return res.redirect('/tasks');
  }

  return res.render('tasks/form', {
    title: `Edit Task: ${task.title} – MOTIVA`,
    mode: 'edit',
    task,
    errors: [],
    categories: CATEGORIES,
    priorities: PRIORITIES,
    statuses: STATUSES,
  });
}

async function createTask(req, res) {
  const errors = validationResult(req);
  const wantsJson =
    req.xhr ||
    (req.headers.accept && req.headers.accept.includes('application/json')) ||
    req.path.startsWith('/api/');

  const {
    title,
    description,
    category,
    priority,
    status,
    start_date,
    due_date,
    reminder_at,
    tz_offset,
    estimated_minutes,
    personal_reason,
    starter_action,
  } = req.body;

  if (!errors.isEmpty()) {
    if (wantsJson) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }
    return res.status(400).render('tasks/form', {
      title: 'Create New Task – MOTIVA',
      mode: 'create',
      task: req.body,
      errors: errors.array(),
      categories: CATEGORIES,
      priorities: PRIORITIES,
      statuses: STATUSES,
    });
  }

  const db = getDb();
  const safeCategory = CATEGORIES.includes(category) ? category : 'Personal';
  const safePriority = PRIORITIES.includes(priority) ? priority : 'Medium';
  const safeStatus = STATUSES.includes(status) ? status : 'Pending';
  const cleanTitle = title.trim();
  const cleanDesc = (description || '').trim();
  const cleanStart = normalizeDateOnly(start_date);
  const cleanDue = normalizeDateOnly(due_date);
  const cleanReminder = parseReminderInput(reminder_at, tz_offset);
  const estMinutes = Math.min(1440, Math.max(2, parseInt(estimated_minutes, 10) || 30));
  const cleanReason = (personal_reason || '').trim();
  const cleanStarter = (starter_action || '').trim();
  const nowIso = new Date().toISOString();
  const completedAt = safeStatus === 'Completed' ? nowIso : null;

  const { rows } = await db.query(
    `INSERT INTO tasks (
      user_id, title, description, category, priority, status,
      start_date, due_date, reminder_at, estimated_minutes,
      personal_reason, starter_action, created_at, updated_at, completed_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
    RETURNING *`,
    [
      req.user.id,
      cleanTitle,
      cleanDesc,
      safeCategory,
      safePriority,
      safeStatus,
      cleanStart,
      cleanDue,
      cleanReminder,
      estMinutes,
      cleanReason,
      cleanStarter,
      nowIso,
      nowIso,
      completedAt,
    ]
  );

  const createdTask = rows[0];
  await syncTaskReminder(db, createdTask);

  await db.query(
    `INSERT INTO activity_logs (user_id, task_id, action, details)
     VALUES ($1, $2, 'task_created', $3)`,
    [req.user.id, createdTask.id, `Created "${cleanTitle}"`]
  );

  if (wantsJson) {
    return res.status(201).json({ success: true, task: createdTask });
  }

  req.setFlash('success', `Task "${cleanTitle}" created! Ready when you are.`);
  return res.redirect('/tasks');
}

async function updateTask(req, res) {
  const db = getDb();
  const taskId = parseInt(req.params.id, 10);
  const wantsJson =
    req.xhr ||
    (req.headers.accept && req.headers.accept.includes('application/json')) ||
    req.path.startsWith('/api/');

  if (!Number.isInteger(taskId) || taskId <= 0) {
    if (wantsJson) return res.status(404).json({ success: false, error: 'Task not found.' });
    req.setFlash('error', 'Task not found or access denied.');
    return res.redirect('/tasks');
  }

  const existingRes = await db.query('SELECT * FROM tasks WHERE id = $1 AND user_id = $2', [
    taskId,
    req.user.id,
  ]);
  const existing = existingRes.rows[0];

  if (!existing) {
    if (wantsJson) {
      return res.status(404).json({ success: false, error: 'Task not found.' });
    }
    req.setFlash('error', 'Task not found or access denied.');
    return res.redirect('/tasks');
  }

  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    if (wantsJson) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }
    return res.status(400).render('tasks/form', {
      title: `Edit Task: ${existing.title} – MOTIVA`,
      mode: 'edit',
      task: { ...existing, ...req.body, id: existing.id },
      errors: errors.array(),
      categories: CATEGORIES,
      priorities: PRIORITIES,
      statuses: STATUSES,
    });
  }

  const {
    title,
    description,
    category,
    priority,
    status,
    start_date,
    due_date,
    reminder_at,
    tz_offset,
    estimated_minutes,
    personal_reason,
    starter_action,
  } = req.body;

  const safeCategory = CATEGORIES.includes(category) ? category : existing.category;
  const safePriority = PRIORITIES.includes(priority) ? priority : existing.priority;
  const safeStatus = STATUSES.includes(status) ? status : existing.status;
  const cleanTitle = (title || existing.title).trim();
  const cleanDesc = description !== undefined ? description.trim() : existing.description;
  const cleanStart = start_date !== undefined ? normalizeDateOnly(start_date) : existing.start_date;
  const cleanDue = due_date !== undefined ? normalizeDateOnly(due_date) : existing.due_date;
  const cleanReminder =
    reminder_at !== undefined ? parseReminderInput(reminder_at, tz_offset) : existing.reminder_at;
  const estMinutes =
    estimated_minutes !== undefined
      ? Math.min(1440, Math.max(2, parseInt(estimated_minutes, 10) || 30))
      : existing.estimated_minutes;
  const cleanReason =
    personal_reason !== undefined ? personal_reason.trim() : existing.personal_reason;
  const cleanStarter =
    starter_action !== undefined ? starter_action.trim() : existing.starter_action;

  const nowIso = new Date().toISOString();
  let completedAt = existing.completed_at;
  if (safeStatus === 'Completed' && existing.status !== 'Completed') {
    completedAt = nowIso;
  } else if (safeStatus !== 'Completed') {
    completedAt = null;
  }

  const { rows } = await db.query(
    `UPDATE tasks SET
       title = $1, description = $2, category = $3, priority = $4, status = $5,
       start_date = $6, due_date = $7, reminder_at = $8, estimated_minutes = $9,
       personal_reason = $10, starter_action = $11, updated_at = $12, completed_at = $13
     WHERE id = $14 AND user_id = $15
     RETURNING *`,
    [
      cleanTitle,
      cleanDesc,
      safeCategory,
      safePriority,
      safeStatus,
      cleanStart,
      cleanDue,
      cleanReminder,
      estMinutes,
      cleanReason,
      cleanStarter,
      nowIso,
      completedAt,
      taskId,
      req.user.id,
    ]
  );

  const updatedTask = rows[0];
  await syncTaskReminder(db, updatedTask);

  const actionName =
    safeStatus === 'Completed' && existing.status !== 'Completed' ? 'task_completed' : 'task_updated';
  await db.query(
    `INSERT INTO activity_logs (user_id, task_id, action, details)
     VALUES ($1, $2, $3, $4)`,
    [
      req.user.id,
      taskId,
      actionName,
      actionName === 'task_completed' ? `Completed "${cleanTitle}"` : `Updated "${cleanTitle}"`,
    ]
  );

  if (wantsJson) {
    return res.json({ success: true, task: updatedTask });
  }

  req.setFlash('success', `Task "${cleanTitle}" updated.`);
  return res.redirect('/tasks');
}

async function updateTaskStatus(req, res) {
  const db = getDb();
  const taskId = parseInt(req.params.id, 10);
  const { status } = req.body;
  const wantsJson =
    req.xhr ||
    (req.headers.accept && req.headers.accept.includes('application/json')) ||
    req.path.startsWith('/api/');

  if (!STATUSES.includes(status)) {
    if (wantsJson) {
      return res.status(400).json({ success: false, error: 'Invalid status value.' });
    }
    req.setFlash('error', 'Invalid task status.');
    return res.redirect('/tasks');
  }

  if (!Number.isInteger(taskId) || taskId <= 0) {
    if (wantsJson) return res.status(404).json({ success: false, error: 'Task not found.' });
    req.setFlash('error', 'Task not found or access denied.');
    return res.redirect('/tasks');
  }

  const existingRes = await db.query('SELECT * FROM tasks WHERE id = $1 AND user_id = $2', [
    taskId,
    req.user.id,
  ]);
  const existing = existingRes.rows[0];

  if (!existing) {
    if (wantsJson) {
      return res.status(404).json({ success: false, error: 'Task not found.' });
    }
    req.setFlash('error', 'Task not found or access denied.');
    return res.redirect('/tasks');
  }

  const nowIso = new Date().toISOString();
  const completedAt = status === 'Completed' ? nowIso : null;

  const { rows } = await db.query(
    `UPDATE tasks SET status = $1, updated_at = $2, completed_at = $3
     WHERE id = $4 AND user_id = $5
     RETURNING *`,
    [status, nowIso, completedAt, taskId, req.user.id]
  );

  const updatedTask = rows[0];
  await syncTaskReminder(db, updatedTask);

  const actionName = status === 'Completed' ? 'task_completed' : 'status_changed';
  await db.query(
    `INSERT INTO activity_logs (user_id, task_id, action, details)
     VALUES ($1, $2, $3, $4)`,
    [req.user.id, taskId, actionName, `Marked "${existing.title}" as ${status}`]
  );

  if (wantsJson) {
    return res.json({ success: true, task: updatedTask });
  }

  req.setFlash(
    'success',
    status === 'Completed'
      ? `Great job completing "${existing.title}"!`
      : `Updated "${existing.title}" to ${status}.`
  );
  return res.redirect(getSafeRedirectPath(req, '/tasks'));
}

async function completeTwoMinuteStarter(req, res) {
  const db = getDb();
  const taskId = parseInt(req.params.id, 10);
  if (!Number.isInteger(taskId) || taskId <= 0) {
    return res.status(404).json({ success: false, error: 'Task not found.' });
  }

  const existingRes = await db.query('SELECT * FROM tasks WHERE id = $1 AND user_id = $2', [
    taskId,
    req.user.id,
  ]);
  const existing = existingRes.rows[0];

  if (!existing) {
    return res.status(404).json({ success: false, error: 'Task not found.' });
  }

  const nowIso = new Date().toISOString();
  const nextStatus = existing.status === 'Pending' ? 'In Progress' : existing.status;

  const { rows } = await db.query(
    `UPDATE tasks
     SET starter_completed = 1, status = $1, updated_at = $2
     WHERE id = $3 AND user_id = $4
     RETURNING *`,
    [nextStatus, nowIso, taskId, req.user.id]
  );

  await db.query(
    `INSERT INTO activity_logs (user_id, task_id, action, details)
     VALUES ($1, $2, 'starter_completed', $3)`,
    [req.user.id, taskId, `Completed 2-minute starter for "${existing.title}"`]
  );

  return res.json({
    success: true,
    task: rows[0],
    encouragement:
      'Amazing! You overcame the hardest part—starting. Keep going at your own pace or save your momentum for the next step.',
  });
}

async function deleteTask(req, res) {
  const db = getDb();
  const taskId = parseInt(req.params.id, 10);
  const wantsJson =
    req.xhr ||
    (req.headers.accept && req.headers.accept.includes('application/json')) ||
    req.path.startsWith('/api/');

  if (!Number.isInteger(taskId) || taskId <= 0) {
    if (wantsJson) return res.status(404).json({ success: false, error: 'Task not found.' });
    req.setFlash('error', 'Task not found or access denied.');
    return res.redirect('/tasks');
  }

  const deletedRes = await db.query(
    'DELETE FROM tasks WHERE id = $1 AND user_id = $2 RETURNING title',
    [taskId, req.user.id]
  );
  const existing = deletedRes.rows[0];

  if (!existing) {
    if (wantsJson) {
      return res.status(404).json({ success: false, error: 'Task not found.' });
    }
    req.setFlash('error', 'Task not found or access denied.');
    return res.redirect('/tasks');
  }

  await db.query(
    `INSERT INTO activity_logs (user_id, task_id, action, details)
     VALUES ($1, NULL, 'task_deleted', $2)`,
    [req.user.id, `Deleted "${existing.title}"`]
  );

  if (wantsJson) {
    return res.json({ success: true });
  }

  req.setFlash('success', `Task "${existing.title}" was deleted.`);
  return res.redirect(getSafeRedirectPath(req, '/tasks'));
}

async function getTasksApi(req, res) {
  const db = getDb();
  const todayYmd = formatLocalDate(new Date(), req.userTimeZone);
  const { tasks, filters } = await buildFilteredTasks(db, req.user.id, req.query, todayYmd);
  return res.json({ success: true, tasks, filters });
}

module.exports = {
  CATEGORIES,
  PRIORITIES,
  STATUSES,
  listTasks,
  listTodayTasks,
  listUpcomingTasks,
  listCompletedTasks,
  showNewTaskForm,
  showEditTaskForm,
  createTask,
  updateTask,
  updateTaskStatus,
  completeTwoMinuteStarter,
  deleteTask,
  getTasksApi,
};

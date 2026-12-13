/**
 * MOTIVA Analytics & Timezone Service
 * Computes all dashboard and productivity statistics directly from PostgreSQL records.
 */

function isValidTimeZone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Format a Date (or ISO string) as YYYY-MM-DD in the user's IANA timezone.
 */
function formatLocalDate(dateInput, timeZone = 'UTC') {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/**
 * Get current hour (0-23) in the user's local timezone for dynamic greeting.
 */
function getLocalHour(timeZone = 'UTC', nowDate = new Date()) {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    hour: 'numeric',
    hour12: false,
  }).format(nowDate);
  const parsed = parseInt(hourStr, 10);
  return Number.isNaN(parsed) ? 12 : parsed % 24;
}

function getTimeGreeting(timeZone = 'UTC', nowDate = new Date()) {
  const hour = getLocalHour(timeZone, nowDate);
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  if (hour >= 17 && hour < 22) return 'Good evening';
  return 'Good night';
}

function formatReadableDate(timeZone = 'UTC', nowDate = new Date()) {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(nowDate);
}

function shiftDateString(ymd, deltaDays) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getLastNDates(todayYmd, count) {
  const dates = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    dates.push(shiftDateString(todayYmd, -i));
  }
  return dates;
}

/**
 * Compute comprehensive user statistics from actual PostgreSQL database records.
 */
async function getUserAnalytics(db, userId, timeZone = 'UTC', nowDate = new Date()) {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const todayYmd = formatLocalDate(nowDate, safeTz);

  const [tasksRes, activityRes, goalsRes, completedRes] = await Promise.all([
    db.query(
      `SELECT id, title, category, priority, status, start_date, due_date,
              estimated_minutes, starter_completed, created_at, completed_at
       FROM tasks
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [userId]
    ),
    db.query(
      `SELECT a.id, a.action, a.details, a.created_at, t.title AS task_title
       FROM activity_logs a
       LEFT JOIN tasks t ON t.id = a.task_id
       WHERE a.user_id = $1
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 10`,
      [userId]
    ),
    db.query(
      `SELECT
         COUNT(*)::int AS "totalGoals",
         COALESCE(SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END), 0)::int AS "activeGoals",
         COALESCE(SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END), 0)::int AS "completedGoals"
       FROM goals
       WHERE user_id = $1`,
      [userId]
    ),
    db.query(
      `SELECT id, title, category, priority, completed_at, starter_action, personal_reason
       FROM tasks
       WHERE user_id = $1 AND status = 'Completed'
       ORDER BY completed_at DESC, updated_at DESC
       LIMIT 20`,
      [userId]
    ),
  ]);

  const tasks = tasksRes.rows;
  const total = tasks.length;
  let completed = 0;
  let pending = 0;
  let inProgress = 0;
  let overdue = 0;
  let completedToday = 0;
  let dueTodayTotal = 0;
  let dueTodayCompleted = 0;
  let startersCompleted = 0;

  const completionDateCounts = new Map();
  const createdDateCounts = new Map();
  const categoryCounts = {
    Personal: { total: 0, completed: 0 },
    Education: { total: 0, completed: 0 },
    Work: { total: 0, completed: 0 },
    Projects: { total: 0, completed: 0 },
    Health: { total: 0, completed: 0 },
    Other: { total: 0, completed: 0 },
  };
  const priorityCounts = {
    Low: 0,
    Medium: 0,
    High: 0,
    Urgent: 0,
  };

  for (const t of tasks) {
    if (t.status === 'Completed') completed += 1;
    else if (t.status === 'In Progress') inProgress += 1;
    else pending += 1;

    if (t.starter_completed) startersCompleted += 1;

    if (t.due_date && t.due_date < todayYmd && t.status !== 'Completed') {
      overdue += 1;
    }

    if (t.due_date === todayYmd) {
      dueTodayTotal += 1;
      if (t.status === 'Completed') dueTodayCompleted += 1;
    }

    if (categoryCounts[t.category]) {
      categoryCounts[t.category].total += 1;
      if (t.status === 'Completed') categoryCounts[t.category].completed += 1;
    }

    if (priorityCounts[t.priority] !== undefined) {
      priorityCounts[t.priority] += 1;
    }

    const createdLocal = formatLocalDate(t.created_at, safeTz);
    if (createdLocal) {
      createdDateCounts.set(createdLocal, (createdDateCounts.get(createdLocal) || 0) + 1);
    }

    if (t.status === 'Completed' && t.completed_at) {
      const completedLocal = formatLocalDate(t.completed_at, safeTz);
      if (completedLocal) {
        completionDateCounts.set(completedLocal, (completionDateCounts.get(completedLocal) || 0) + 1);
        if (completedLocal === todayYmd) {
          completedToday += 1;
        }
      }
    }
  }

  let dailyCompletionPct = 0;
  if (dueTodayTotal > 0) {
    dailyCompletionPct = Math.round((dueTodayCompleted / dueTodayTotal) * 100);
  } else if (completedToday > 0) {
    dailyCompletionPct = 100;
  }

  const overallCompletionPct = total > 0 ? Math.round((completed / total) * 100) : 0;

  const last7Dates = getLastNDates(todayYmd, 7);
  const weeklyLabels = last7Dates.map((d) => {
    const [y, m, day] = d.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', {
      weekday: 'short',
      timeZone: 'UTC',
    });
  });
  const weeklyCompleted = last7Dates.map((d) => completionDateCounts.get(d) || 0);
  const weeklyCreated = last7Dates.map((d) => createdDateCounts.get(d) || 0);
  const weeklyCompletedTotal = weeklyCompleted.reduce((a, b) => a + b, 0);

  const last30Dates = getLastNDates(todayYmd, 30);
  const monthlyLabels = last30Dates.map((d) => d.slice(5));
  const monthlyCompleted = last30Dates.map((d) => completionDateCounts.get(d) || 0);
  const monthlyCompletedTotal = monthlyCompleted.reduce((a, b) => a + b, 0);

  let streak = 0;
  let cursor = completionDateCounts.has(todayYmd) ? todayYmd : shiftDateString(todayYmd, -1);
  while (completionDateCounts.get(cursor) > 0) {
    streak += 1;
    cursor = shiftDateString(cursor, -1);
  }

  const sortedActiveDays = Array.from(completionDateCounts.keys()).sort();
  let bestStreak = 0;
  let runningStreak = 0;
  let prevDay = null;
  let bestDay = null;
  let bestDayCount = 0;

  for (const day of sortedActiveDays) {
    const count = completionDateCounts.get(day) || 0;
    if (count > bestDayCount) {
      bestDayCount = count;
      bestDay = day;
    }
    if (prevDay && shiftDateString(prevDay, 1) === day) {
      runningStreak += 1;
    } else {
      runningStreak = 1;
    }
    if (runningStreak > bestStreak) bestStreak = runningStreak;
    prevDay = day;
  }

  const goalCounts = goalsRes.rows[0] || {};

  return {
    todayYmd,
    timeZone: safeTz,
    greeting: getTimeGreeting(safeTz, nowDate),
    readableDate: formatReadableDate(safeTz, nowDate),
    counts: {
      total,
      completed,
      pending,
      inProgress,
      overdue,
      dueTodayTotal,
      dueTodayCompleted,
      completedToday,
      startersCompleted,
      weeklyCompletedTotal,
      monthlyCompletedTotal,
      activeDaysCount: sortedActiveDays.length,
      totalGoals: Number(goalCounts.totalGoals || 0),
      activeGoals: Number(goalCounts.activeGoals || 0),
      completedGoals: Number(goalCounts.completedGoals || 0),
    },
    dailyCompletionPct,
    overallCompletionPct,
    streak,
    bestStreak,
    bestDay,
    bestDayCount,
    charts: {
      weekly: {
        labels: weeklyLabels,
        completed: weeklyCompleted,
        created: weeklyCreated,
      },
      monthly: {
        labels: monthlyLabels,
        completed: monthlyCompleted,
      },
      categories: categoryCounts,
      priorities: priorityCounts,
    },
    recentActivity: activityRes.rows,
    completedHistory: completedRes.rows,
  };
}

module.exports = {
  isValidTimeZone,
  formatLocalDate,
  getLocalHour,
  getTimeGreeting,
  formatReadableDate,
  getUserAnalytics,
};

const { getDb } = require('../config/database');
const { getUserAnalytics } = require('../services/analyticsService');
const { getDailyQuote, getDailyEncouragement } = require('../services/motivationService');
const { getUserReminders } = require('../services/reminderService');
const { CATEGORIES, PRIORITIES, STATUSES } = require('./taskController');

async function showDashboard(req, res) {
  const db = getDb();
  const analytics = await getUserAnalytics(db, req.user.id, req.userTimeZone);
  const dailyQuote = getDailyQuote(analytics.todayYmd);
  const encouragement = getDailyEncouragement({
    total: analytics.counts.total,
    completed: analytics.counts.completed,
    completedToday: analytics.counts.completedToday,
    streak: analytics.streak,
  });

  const [reminders, todaysRes, upcomingRes, overdueRes, favRes] = await Promise.all([
    getUserReminders(db, req.user.id),
    db.query(
      `SELECT * FROM tasks
       WHERE user_id = $1
         AND (due_date = $2 OR (start_date = $2 AND status != 'Completed'))
       ORDER BY CASE status WHEN 'Completed' THEN 1 ELSE 0 END ASC,
                CASE priority WHEN 'Urgent' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 ELSE 4 END ASC,
                id DESC
       LIMIT 8`,
      [req.user.id, analytics.todayYmd]
    ),
    db.query(
      `SELECT * FROM tasks
       WHERE user_id = $1
         AND status != 'Completed'
         AND due_date IS NOT NULL
         AND due_date >= $2
       ORDER BY due_date ASC,
                CASE priority WHEN 'Urgent' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 ELSE 4 END ASC
       LIMIT 6`,
      [req.user.id, analytics.todayYmd]
    ),
    db.query(
      `SELECT * FROM tasks
       WHERE user_id = $1
         AND status != 'Completed'
         AND due_date IS NOT NULL
         AND due_date < $2
       ORDER BY due_date ASC
       LIMIT 5`,
      [req.user.id, analytics.todayYmd]
    ),
    db.query('SELECT id FROM favorite_quotes WHERE user_id = $1 AND quote = $2', [
      req.user.id,
      dailyQuote.quote,
    ]),
  ]);

  return res.render('dashboard/index', {
    title: 'Dashboard – MOTIVA',
    analytics,
    dailyQuote,
    isFavoriteQuote: favRes.rows.length > 0,
    encouragement,
    todaysTasks: todaysRes.rows,
    upcomingDeadlines: upcomingRes.rows,
    overdueTasks: overdueRes.rows,
    activeReminders: reminders.active,
    upcomingReminders: reminders.upcoming,
    categories: CATEGORIES,
    priorities: PRIORITIES,
    statuses: STATUSES,
  });
}

async function showProductivityPage(req, res) {
  const db = getDb();
  const analytics = await getUserAnalytics(db, req.user.id, req.userTimeZone);
  const encouragement = getDailyEncouragement({
    total: analytics.counts.total,
    completed: analytics.counts.completed,
    completedToday: analytics.counts.completedToday,
    streak: analytics.streak,
  });

  return res.render('analytics/index', {
    title: 'Productivity Tracker – MOTIVA',
    analytics,
    encouragement,
  });
}

module.exports = {
  showDashboard,
  showProductivityPage,
};

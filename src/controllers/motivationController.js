const { validationResult } = require('express-validator');
const { getDb } = require('../config/database');
const { getUserAnalytics } = require('../services/analyticsService');
const { getSafeRedirectPath } = require('../middleware/authMiddleware');
const {
  QUOTE_CATEGORIES,
  SMALL_STEP_SUGGESTIONS,
  getDailyQuote,
  getAllQuotes,
  getDailyEncouragement,
  getAchievementMilestones,
  generateFutureSelfMessage,
} = require('../services/motivationService');

async function showMotivationCenter(req, res) {
  const db = getDb();
  const selectedCategory = QUOTE_CATEGORIES.includes(req.query.category)
    ? req.query.category
    : 'All';

  const analytics = await getUserAnalytics(db, req.user.id, req.userTimeZone);
  const dailyQuote = getDailyQuote(analytics.todayYmd);
  const quotes = selectedCategory === 'All' ? getAllQuotes() : getAllQuotes(selectedCategory);

  const [favRes, goalsRes, activeTasksRes] = await Promise.all([
    db.query('SELECT * FROM favorite_quotes WHERE user_id = $1 ORDER BY created_at DESC, id DESC', [
      req.user.id,
    ]),
    db.query(
      `SELECT * FROM goals
       WHERE user_id = $1
       ORDER BY CASE status WHEN 'Active' THEN 1 WHEN 'Paused' THEN 2 ELSE 3 END ASC,
                COALESCE(target_date, '9999-12-31') ASC, id DESC`,
      [req.user.id]
    ),
    db.query(
      `SELECT * FROM tasks
       WHERE user_id = $1 AND status != 'Completed'
       ORDER BY CASE priority WHEN 'Urgent' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 ELSE 4 END ASC,
                id DESC
       LIMIT 3`,
      [req.user.id]
    ),
  ]);

  const favoriteQuotes = favRes.rows;
  const favoriteSet = new Set(favoriteQuotes.map((f) => f.quote));

  const encouragement = getDailyEncouragement({
    total: analytics.counts.total,
    completed: analytics.counts.completed,
    completedToday: analytics.counts.completedToday,
    streak: analytics.streak,
  });

  const achievements = getAchievementMilestones({
    completed: analytics.counts.completed,
    streak: analytics.streak,
    completedToday: analytics.counts.completedToday,
    activeGoals: analytics.counts.activeGoals,
    completedGoals: analytics.counts.completedGoals,
  });

  const futureSelfPreviews = activeTasksRes.rows.map((t) =>
    generateFutureSelfMessage(t, -1, Boolean(t.due_date && t.due_date < analytics.todayYmd))
  );

  return res.render('motivation/index', {
    title: 'Motivation Center – MOTIVA',
    dailyQuote,
    quotes,
    categories: QUOTE_CATEGORIES,
    selectedCategory,
    favoriteQuotes,
    favoriteSet,
    goals: goalsRes.rows,
    encouragement,
    achievements,
    smallSteps: SMALL_STEP_SUGGESTIONS,
    futureSelfPreviews,
  });
}

async function toggleFavoriteQuote(req, res) {
  const db = getDb();
  const { quote, author, category } = req.body;
  const cleanQuote = (quote || '').trim();
  const cleanAuthor = (author || 'MOTIVA').trim().slice(0, 100);
  const cleanCategory = QUOTE_CATEGORIES.includes(category) ? category : 'Discipline';

  const wantsJson =
    req.xhr ||
    (req.headers.accept && req.headers.accept.includes('application/json')) ||
    req.path.startsWith('/api/');

  if (!cleanQuote) {
    if (wantsJson) return res.status(400).json({ success: false, error: 'Quote is required.' });
    req.setFlash('error', 'Quote cannot be empty.');
    return res.redirect('/motivation');
  }

  const { rows } = await db.query(
    'SELECT id FROM favorite_quotes WHERE user_id = $1 AND quote = $2',
    [req.user.id, cleanQuote]
  );
  const existing = rows[0];

  let saved = false;
  if (existing) {
    await db.query('DELETE FROM favorite_quotes WHERE id = $1 AND user_id = $2', [
      existing.id,
      req.user.id,
    ]);
    saved = false;
  } else {
    await db.query(
      'INSERT INTO favorite_quotes (user_id, quote, author, category) VALUES ($1, $2, $3, $4)',
      [req.user.id, cleanQuote, cleanAuthor, cleanCategory]
    );
    saved = true;
  }

  if (wantsJson) {
    return res.json({ success: true, saved });
  }

  req.setFlash('success', saved ? 'Saved to your favorite quotes!' : 'Removed from favorites.');
  return res.redirect(getSafeRedirectPath(req, '/motivation'));
}

async function createGoal(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    req.setFlash('error', errors.array()[0].msg);
    return res.redirect('/motivation');
  }

  const db = getDb();
  const { title, description, target_date } = req.body;
  const cleanTitle = title.trim();
  const cleanDesc = (description || '').trim();
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(target_date || '') ? target_date : null;

  await db.query(
    `INSERT INTO goals (user_id, title, description, target_date, status)
     VALUES ($1, $2, $3, $4, 'Active')`,
    [req.user.id, cleanTitle, cleanDesc, cleanDate]
  );

  await db.query(
    `INSERT INTO activity_logs (user_id, action, details)
     VALUES ($1, 'goal_created', $2)`,
    [req.user.id, `Added personal goal "${cleanTitle}"`]
  );

  req.setFlash('success', `Goal "${cleanTitle}" added to your Motivation Center!`);
  return res.redirect('/motivation');
}

async function updateGoalStatus(req, res) {
  const db = getDb();
  const goalId = parseInt(req.params.id, 10);
  const { status } = req.body;
  const validStatuses = ['Active', 'Completed', 'Paused'];

  if (!Number.isInteger(goalId) || goalId <= 0 || !validStatuses.includes(status)) {
    req.setFlash('error', 'Invalid goal status.');
    return res.redirect('/motivation');
  }

  const { rows } = await db.query('SELECT * FROM goals WHERE id = $1 AND user_id = $2', [
    goalId,
    req.user.id,
  ]);
  const goal = rows[0];
  if (!goal) {
    req.setFlash('error', 'Goal not found.');
    return res.redirect('/motivation');
  }

  await db.query('UPDATE goals SET status = $1 WHERE id = $2 AND user_id = $3', [
    status,
    goalId,
    req.user.id,
  ]);

  if (status === 'Completed') {
    await db.query(
      `INSERT INTO activity_logs (user_id, action, details)
       VALUES ($1, 'goal_completed', $2)`,
      [req.user.id, `Completed personal goal "${goal.title}"`]
    );
  }

  req.setFlash('success', `Goal "${goal.title}" marked as ${status}.`);
  return res.redirect('/motivation');
}

async function deleteGoal(req, res) {
  const db = getDb();
  const goalId = parseInt(req.params.id, 10);
  if (!Number.isInteger(goalId) || goalId <= 0) {
    req.setFlash('error', 'Goal not found.');
    return res.redirect('/motivation');
  }

  const result = await db.query('DELETE FROM goals WHERE id = $1 AND user_id = $2', [
    goalId,
    req.user.id,
  ]);

  if (result.rowCount === 0) {
    req.setFlash('error', 'Goal not found.');
  } else {
    req.setFlash('success', 'Goal deleted.');
  }
  return res.redirect('/motivation');
}

module.exports = {
  showMotivationCenter,
  toggleFavoriteQuote,
  createGoal,
  updateGoalStatus,
  deleteGoal,
};

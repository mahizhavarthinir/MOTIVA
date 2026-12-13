const express = require('express');
const { body } = require('express-validator');
const dashboardController = require('../controllers/dashboardController');
const motivationController = require('../controllers/motivationController');
const { asyncHandler, requireAuth } = require('../middleware/authMiddleware');

const router = express.Router();

const goalValidation = [
  body('title')
    .trim()
    .isLength({ min: 2, max: 140 })
    .withMessage('Goal title must be between 2 and 140 characters.'),
  body('description')
    .optional({ values: 'falsy' })
    .isLength({ max: 500 })
    .withMessage('Goal description must be under 500 characters.'),
];

router.get('/dashboard', requireAuth, asyncHandler(dashboardController.showDashboard));
router.get('/productivity', requireAuth, asyncHandler(dashboardController.showProductivityPage));

router.get('/motivation', requireAuth, asyncHandler(motivationController.showMotivationCenter));
router.post(
  '/motivation/quotes/favorite',
  requireAuth,
  asyncHandler(motivationController.toggleFavoriteQuote)
);
router.post(
  '/api/motivation/quotes/favorite',
  requireAuth,
  asyncHandler(motivationController.toggleFavoriteQuote)
);
router.post(
  '/motivation/goals',
  requireAuth,
  goalValidation,
  asyncHandler(motivationController.createGoal)
);
router.post(
  '/motivation/goals/:id/status',
  requireAuth,
  asyncHandler(motivationController.updateGoalStatus)
);
router.post(
  '/motivation/goals/:id/delete',
  requireAuth,
  asyncHandler(motivationController.deleteGoal)
);

module.exports = router;

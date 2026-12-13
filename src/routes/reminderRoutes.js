const express = require('express');
const reminderController = require('../controllers/reminderController');
const { asyncHandler, requireAuth } = require('../middleware/authMiddleware');

const router = express.Router();

router.get('/api/reminders', requireAuth, asyncHandler(reminderController.getRemindersApi));

router.post('/reminders/:id/snooze', requireAuth, asyncHandler(reminderController.handleSnooze));
router.post('/api/reminders/:id/snooze', requireAuth, asyncHandler(reminderController.handleSnooze));

router.post('/reminders/:id/dismiss', requireAuth, asyncHandler(reminderController.handleDismiss));
router.post(
  '/api/reminders/:id/dismiss',
  requireAuth,
  asyncHandler(reminderController.handleDismiss)
);

router.post(
  '/reminders/:id/complete',
  requireAuth,
  asyncHandler(reminderController.handleComplete)
);
router.post(
  '/api/reminders/:id/complete',
  requireAuth,
  asyncHandler(reminderController.handleComplete)
);

router.post(
  '/reminders/:id/reschedule',
  requireAuth,
  asyncHandler(reminderController.handleReschedule)
);
router.post(
  '/api/reminders/:id/reschedule',
  requireAuth,
  asyncHandler(reminderController.handleReschedule)
);

module.exports = router;

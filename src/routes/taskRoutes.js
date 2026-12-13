const express = require('express');
const { body } = require('express-validator');
const taskController = require('../controllers/taskController');
const { asyncHandler, requireAuth } = require('../middleware/authMiddleware');

const router = express.Router();

const taskValidation = [
  body('title')
    .trim()
    .isLength({ min: 1, max: 160 })
    .withMessage('Task title is required and must be under 160 characters.'),
  body('category')
    .optional({ values: 'falsy' })
    .isIn(taskController.CATEGORIES)
    .withMessage('Please select a valid category.'),
  body('priority')
    .optional({ values: 'falsy' })
    .isIn(taskController.PRIORITIES)
    .withMessage('Please select a valid priority.'),
  body('status')
    .optional({ values: 'falsy' })
    .isIn(taskController.STATUSES)
    .withMessage('Please select a valid status.'),
  body('estimated_minutes')
    .optional({ values: 'falsy' })
    .isInt({ min: 2, max: 1440 })
    .withMessage('Estimated duration must be between 2 and 1440 minutes.'),
  body('personal_reason')
    .optional({ values: 'falsy' })
    .isLength({ max: 500 })
    .withMessage('Personal reason must be under 500 characters.'),
  body('starter_action')
    .optional({ values: 'falsy' })
    .isLength({ max: 300 })
    .withMessage('Two-minute starter action must be under 300 characters.'),
];

// Page routes
router.get('/tasks', requireAuth, asyncHandler(taskController.listTasks));
router.get('/tasks/today', requireAuth, asyncHandler(taskController.listTodayTasks));
router.get('/tasks/upcoming', requireAuth, asyncHandler(taskController.listUpcomingTasks));
router.get('/tasks/completed', requireAuth, asyncHandler(taskController.listCompletedTasks));
router.get('/tasks/new', requireAuth, taskController.showNewTaskForm);
router.post('/tasks', requireAuth, taskValidation, asyncHandler(taskController.createTask));

router.get('/tasks/:id/edit', requireAuth, asyncHandler(taskController.showEditTaskForm));
router.post('/tasks/:id', requireAuth, taskValidation, asyncHandler(taskController.updateTask));
router.post('/tasks/:id/status', requireAuth, asyncHandler(taskController.updateTaskStatus));
router.post('/tasks/:id/delete', requireAuth, asyncHandler(taskController.deleteTask));

// JSON API routes
router.get('/api/tasks', requireAuth, asyncHandler(taskController.getTasksApi));
router.post('/api/tasks', requireAuth, taskValidation, asyncHandler(taskController.createTask));
router.put('/api/tasks/:id', requireAuth, taskValidation, asyncHandler(taskController.updateTask));
router.patch('/api/tasks/:id/status', requireAuth, asyncHandler(taskController.updateTaskStatus));
router.post(
  '/api/tasks/:id/starter-complete',
  requireAuth,
  asyncHandler(taskController.completeTwoMinuteStarter)
);
router.delete('/api/tasks/:id', requireAuth, asyncHandler(taskController.deleteTask));

module.exports = router;

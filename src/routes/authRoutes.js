const express = require('express');
const { body } = require('express-validator');
const authController = require('../controllers/authController');
const {
  asyncHandler,
  requireAuth,
  redirectIfAuthenticated,
} = require('../middleware/authMiddleware');

const router = express.Router();

const registerValidation = [
  body('name')
    .trim()
    .isLength({ min: 2, max: 80 })
    .withMessage('Full name must be between 2 and 80 characters.'),
  body('email')
    .trim()
    .isEmail()
    .withMessage('Please enter a valid email address.')
    .normalizeEmail(),
  body('password')
    .isLength({ min: 8, max: 128 })
    .withMessage('Password must be at least 8 characters long.')
    .matches(/^(?=.*[A-Za-z])(?=.*\d).+$/)
    .withMessage('Password must contain at least one letter and one number.'),
  body('confirmPassword').custom((value, { req }) => {
    if (value !== req.body.password) {
      throw new Error('Password confirmation does not match.');
    }
    return true;
  }),
];

const loginValidation = [
  body('email').trim().isEmail().withMessage('Please enter a valid email address.'),
  body('password').notEmpty().withMessage('Please enter your password.'),
];

const profileValidation = [
  body('name')
    .trim()
    .isLength({ min: 2, max: 80 })
    .withMessage('Name must be between 2 and 80 characters.'),
];

const passwordUpdateValidation = [
  body('current_password').notEmpty().withMessage('Current password is required.'),
  body('new_password')
    .isLength({ min: 8, max: 128 })
    .withMessage('New password must be at least 8 characters long.')
    .matches(/^(?=.*[A-Za-z])(?=.*\d).+$/)
    .withMessage('New password must contain at least one letter and one number.'),
  body('confirm_new_password').custom((value, { req }) => {
    if (value !== req.body.new_password) {
      throw new Error('New password confirmation does not match.');
    }
    return true;
  }),
];

router.get('/', authController.showLanding);
router.get('/register', redirectIfAuthenticated, authController.showRegister);
router.post(
  '/register',
  redirectIfAuthenticated,
  registerValidation,
  asyncHandler(authController.handleRegister)
);

router.get('/login', redirectIfAuthenticated, authController.showLogin);
router.post(
  '/login',
  redirectIfAuthenticated,
  loginValidation,
  asyncHandler(authController.handleLogin)
);

router.post('/logout', requireAuth, authController.handleLogout);

router.get('/profile', requireAuth, asyncHandler(authController.showProfile));
router.post('/profile', requireAuth, profileValidation, asyncHandler(authController.updateProfile));

router.get('/settings', requireAuth, authController.showSettings);
router.post('/settings', requireAuth, asyncHandler(authController.updateSettings));
router.post(
  '/settings/password',
  requireAuth,
  passwordUpdateValidation,
  asyncHandler(authController.updatePassword)
);

router.post('/api/timezone', requireAuth, asyncHandler(authController.syncTimezoneApi));

module.exports = router;

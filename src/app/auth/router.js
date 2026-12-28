/**
 * @file src/app/auth/router.js
 * @description Authentication routes (/api/v1/auth).
 *
 * DTO schemas are defined in validator.js and applied via validate() middleware
 * BEFORE the controller is reached. This is the enforcement point for
 * all auth-related input validation.
 */

import {
  loginSchema,
  refreshSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  registerSchema,
  googleSignInSchema,
  completeProfileSchema,
} from './validator.js';
import { Router } from 'express';
import * as authController from './controller.js';
import * as registrationController from './registration.controller.js';
import { verifyToken, verifyTokenAllowIncomplete } from '../../middlewares/authMiddleware.js';
import { authorizeRoles } from '../../middlewares/roleMiddleware.js';
import { validate } from '../../middlewares/validateMiddleware.js';

const router = Router();

// ── Routes ────────────────────────────────────────────────────────────────

/**
 * @route   POST /api/v1/auth/login
 * @access  Public
 * @desc    Authenticates user credentials and returns JWT tokens.
 */
router.post('/login', validate(loginSchema), authController.login);

/**
 * @route   POST /api/v1/auth/refresh
 * @access  Public (with valid refresh token)
 * @desc    Issues a new access token using the refresh token.
 */
router.post('/refresh', validate(refreshSchema), authController.refreshToken);

/**
 * @route   POST /api/v1/auth/logout
 * @access  Protected
 * @desc    Logs out the current session (client discards token; server logs event).
 */
router.post('/logout', verifyTokenAllowIncomplete, authController.logout);

/**
 * @route   GET /api/v1/auth/me
 * @access  Protected
 * @desc    Returns the authenticated user's own profile.
 */
router.get('/me', verifyTokenAllowIncomplete, authController.getMyProfile);

/**
 * @route   PATCH /api/v1/auth/change-password
 * @access  Protected
 * @desc    Changes the authenticated user's own password.
 */
router.patch(
  '/change-password',
  verifyToken,
  validate(changePasswordSchema),
  authController.changePassword
);

/**
 * @route   POST /api/v1/auth/forgot-password
 * @access  Public
 * @desc    Sends a password reset email to the provided address.
 */
router.post('/forgot-password', validate(forgotPasswordSchema), authController.forgotPassword);

/**
 * @route   POST /api/v1/auth/reset-password
 * @access  Public (with valid reset token)
 * @desc    Resets the password using the token received by email.
 */
router.post('/reset-password', validate(resetPasswordSchema), authController.resetPassword);

/**
 * @route   POST /api/v1/auth/register
 * @access  Public
 * @desc    Self-registration of a website customer (CUSTOMER role) with email + password.
 */
router.post('/register', validate(registerSchema), registrationController.register);

/**
 * @route   POST /api/v1/auth/google
 * @access  Public (Firebase ID token from Google sign-in)
 * @desc    Signs a customer in with Google; creates an incomplete account on first use.
 */
router.post('/google', validate(googleSignInSchema), registrationController.googleSignIn);

/**
 * @route   PATCH /api/v1/auth/complete-profile
 * @access  Protected (allowed while the customer profile is incomplete)
 * @desc    Fills the missing profile fields (phone, password, full name) and links the Customer.
 */
router.patch(
  '/complete-profile',
  verifyTokenAllowIncomplete,
  validate(completeProfileSchema),
  registrationController.completeProfile
);

export default router;

/**
 * @file registration/router.js
 * @description Customer sign-up routes, mounted under /api/v1/auth next to auth/router.js.
 */

import { Router } from 'express';
import * as registrationController from './controller.js';
import { verifyTokenAllowIncomplete } from '../../middlewares/authMiddleware.js';
import { validate } from '../../middlewares/validateMiddleware.js';
import { registerSchema, googleSignInSchema, completeProfileSchema } from './validator.js';

const router = Router();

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

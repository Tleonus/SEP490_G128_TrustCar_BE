/**
 * @file src/app/users/router.js
 * @description Internal staff management routes (/api/v1/users).
 * All routes require Admin role (GBR-03).
 */

import {
  createUserSchema,
  updateUserSchema,
  listUsersQuerySchema,
  updateUserRolesSchema,
  resetPasswordSchema,
  lockUserSchema,
  unlockUserSchema,
} from './validator.js';
import { Router } from 'express';
import * as userController from './controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireAdmin } from '../../middlewares/roleMiddleware.js';
import { validate, validateParams, validateQuery, objectIdParamSchema } from '../../middlewares/validateMiddleware.js';

const router = Router();

// Apply auth + admin guard to ALL routes in this file
router.use(verifyToken, requireAdmin);

// ── Routes ────────────────────────────────────────────────────────────────

/**
 * @route   POST /api/v1/users
 * @access  Admin only
 * @desc    Create a new internal staff account.
 */
router.post('/', validate(createUserSchema), userController.createUser);

/**
 * @route   GET /api/v1/users
 * @access  Admin only
 * @desc    Paginated list of all staff accounts with optional filters.
 */
router.get('/', validateQuery(listUsersQuerySchema), userController.listUsers);

/**
 * @route   GET /api/v1/users/roles
 * @access  Admin only
 * @desc    Roles assignable to staff accounts (KAN-93). Must be declared before
 *          GET /:id, otherwise "roles" would be read as a user id.
 */
router.get('/roles', userController.listAssignableRoles);

/**
 * @route   GET /api/v1/users/:id
 * @access  Admin only
 * @desc    Retrieve a single user account by ID.
 */
router.get(
  '/:id',
  validateParams(objectIdParamSchema),
  userController.getUserById
);

/**
 * @route   PUT /api/v1/users/:id
 * @access  Admin only
 * @desc    Update mutable profile fields (name, phone, role).
 */
router.put(
  '/:id',
  validateParams(objectIdParamSchema),
  validate(updateUserSchema),
  userController.updateUser
);

/**
 * @route   PUT /api/v1/users/:id/roles
 * @access  Admin only
 * @desc    Replace the full role set of a staff user (KAN-93).
 */
router.put(
  '/:id/roles',
  validateParams(objectIdParamSchema),
  validate(updateUserRolesSchema),
  userController.updateUserRoles
);

/**
 * @route   PATCH /api/v1/users/:id/deactivate
 * @access  Admin only
 * @desc    Deactivates (soft-delete) a staff account. Cannot self-deactivate.
 */
router.patch(
  '/:id/deactivate',
  validateParams(objectIdParamSchema),
  userController.deactivateUser
);

/**
 * @route   PATCH /api/v1/users/:id/activate
 * @access  Admin only
 * @desc    Reactivates a previously deactivated account.
 */
router.patch(
  '/:id/activate',
  validateParams(objectIdParamSchema),
  userController.activateUser
);

/**
 * @route   POST /api/v1/users/:id/reset-password   (KAN-101)
 * @access  Admin only
 * @desc    Generates a random password, emails it to the user, revokes all sessions.
 */
router.post(
  '/:id/reset-password',
  validateParams(objectIdParamSchema),
  validate(resetPasswordSchema),
  userController.resetUserPassword
);

/**
 * @route   POST /api/v1/users/:id/lock              (KAN-101)
 * @access  Admin only
 * @desc    Locks an account until an admin unlocks it; kicks every active session.
 */
router.post(
  '/:id/lock',
  validateParams(objectIdParamSchema),
  validate(lockUserSchema),
  userController.lockUser
);

/**
 * @route   POST /api/v1/users/:id/unlock            (KAN-101)
 * @access  Admin only
 * @desc    Clears any lock (admin or auto-rate-limit) and resets failure counter.
 */
router.post(
  '/:id/unlock',
  validateParams(objectIdParamSchema),
  validate(unlockUserSchema),
  userController.unlockUser
);

export default router;

/**
 * @file userController.js
 * @description Internal staff management controller (Admin-only).
 * Contains ZERO business logic; delegates everything to userService.js.
 *
 * Routes handled:
 * - POST   /api/v1/users            → createUser
 * - GET    /api/v1/users            → listUsers
 * - GET    /api/v1/users/:id        → getUserById
 * - PUT    /api/v1/users/:id        → updateUser
 * - PATCH  /api/v1/users/:id/deactivate  → deactivateUser
 * - PATCH  /api/v1/users/:id/activate    → activateUser
 */

import * as userService from '../services/userService.js';
import { sendSuccess, sendPaginated } from '../utils/apiResponse.js';

/**
 * @route   POST /api/v1/users
 * @access  Admin only
 * @body    { fullName, email, password, roleName, phone? }
 */
export const createUser = async (req, res, next) => {
  try {
    const user = await userService.createUser({
      ...req.body,
      createdByUserId: req.userId,
      ipAddress: req.ip,
    });
    return sendSuccess(res, 201, 'User account created successfully.', user);
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/v1/users
 * @access  Admin only
 * @query   { page, limit, roleName, isActive, search }
 */
export const listUsers = async (req, res, next) => {
  try {
    const { items, pagination } = await userService.getUsers(req.query);
    return sendPaginated(res, 'Users retrieved successfully.', items, pagination);
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/v1/users/:id
 * @access  Admin only
 */
export const getUserById = async (req, res, next) => {
  try {
    const user = await userService.getUserById(req.params.id);
    return sendSuccess(res, 200, 'User retrieved successfully.', user);
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PUT /api/v1/users/:id
 * @access  Admin only
 * @body    { fullName?, phone?, roleName? }
 */
export const updateUser = async (req, res, next) => {
  try {
    // `reason` is audit metadata for ADMIN revocation — never a profile field.
    const { roleName, reason, ...updates } = req.body;
    const user = await userService.updateUser({
      userId: req.params.id,
      updates,
      newRoleName: roleName,
      reason,
      updatedByUserId: req.userId,
      ipAddress: req.ip,
    });
    return sendSuccess(res, 200, 'User updated successfully.', user);
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/v1/users/roles
 * @access  Admin only
 * @desc    Roles assignable to staff accounts (KAN-93).
 */
export const listAssignableRoles = async (_req, res, next) => {
  try {
    const roles = await userService.getAssignableRoles();
    return sendSuccess(res, 200, 'Roles retrieved successfully.', roles);
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PUT /api/v1/users/:id/roles
 * @access  Admin only
 * @body    { roleIds: string[] }  (KAN-93)
 */
export const updateUserRoles = async (req, res, next) => {
  try {
    const user = await userService.updateUserRoles({
      userId: req.params.id,
      roleIds: req.body.roleIds,
      reason: req.body.reason,
      updatedByUserId: req.userId,
      ipAddress: req.ip,
    });
    return sendSuccess(res, 200, 'Roles updated.', {
      _id:       user._id,
      roleNames: user.roleNames,
      roleName:  user.roleName,
      roles:     user.roles,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PATCH /api/v1/users/:id/deactivate
 * @access  Admin only
 */
export const deactivateUser = async (req, res, next) => {
  try {
    await userService.deactivateUser({
      targetUserId: req.params.id,
      requestingUserId: req.userId,
      ipAddress: req.ip,
    });
    return sendSuccess(res, 200, 'User account deactivated successfully.');
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PATCH /api/v1/users/:id/activate
 * @access  Admin only
 */
export const activateUser = async (req, res, next) => {
  try {
    await userService.activateUser({
      targetUserId: req.params.id,
      requestingUserId: req.userId,
      ipAddress: req.ip,
    });
    return sendSuccess(res, 200, 'User account activated successfully.');
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/v1/users/:id/reset-password  (KAN-101)
 * @access  Admin only
 * @body    { reason?: string }
 * @desc    Generates a random password, emails it to the user, revokes all sessions.
 */
export const resetUserPassword = async (req, res, next) => {
  try {
    const result = await userService.resetUserPassword({
      targetUserId: req.params.id,
      requestingUserId: req.userId,
      reason: req.body?.reason,
      ipAddress: req.ip,
    });
    return sendSuccess(res, 200, 'Password reset email sent.', result);
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/v1/users/:id/lock  (KAN-101)
 * @access  Admin only
 * @body    { reason: string }
 */
export const lockUser = async (req, res, next) => {
  try {
    const result = await userService.lockUser({
      targetUserId: req.params.id,
      requestingUserId: req.userId,
      reason: req.body?.reason,
      ipAddress: req.ip,
    });
    return sendSuccess(res, 200, 'User account locked.', result);
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/v1/users/:id/unlock  (KAN-101)
 * @access  Admin only
 * @body    { reason?: string }
 */
export const unlockUser = async (req, res, next) => {
  try {
    const result = await userService.unlockUser({
      targetUserId: req.params.id,
      requestingUserId: req.userId,
      reason: req.body?.reason,
      ipAddress: req.ip,
    });
    return sendSuccess(res, 200, 'User account unlocked.', result);
  } catch (error) {
    next(error);
  }
};

export default {
  createUser,
  listUsers,
  listAssignableRoles,
  getUserById,
  updateUser,
  updateUserRoles,
  deactivateUser,
  activateUser,
  resetUserPassword,  // KAN-101
  lockUser,           // KAN-101
  unlockUser,         // KAN-101
};

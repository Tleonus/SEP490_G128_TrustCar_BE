/**
 * @file src/app/cars/router.js
 * @description Protected vehicle inventory management routes (/api/v1/manage/cars).
 * Requires authentication + appropriate car:* permission (Staff & Admin).
 */

import {
  createCarSchema,
  updateCarSchema,
  statusUpdateSchema,
  imageParamsSchema,
} from './validator.js';
import { Router } from 'express';
import * as carController from './controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requirePermission, requireAdmin, requireRole } from '../../middlewares/roleMiddleware.js';
import { validate, validateParams, objectIdParamSchema } from '../../middlewares/validateMiddleware.js';
import { uploadMultiple, requireFile } from '../../middlewares/uploadMiddleware.js';
import { Roles, Permissions } from '../../constants/appConstants.js';

const router = Router();

// Auth guard on all routes
// Internal inventory management: staff only (customer accounts are rejected).
router.use(verifyToken, requireRole(Roles.ADMIN, Roles.SALES_STAFF));

// ── Routes ────────────────────────────────────────────────────────────────

/**
 * @route   POST /api/v1/manage/cars
 * @access  car:create
 */
router.post(
  '/',
  requirePermission(Permissions.CAR_CREATE),
  validate(createCarSchema),
  carController.createCar
);

/**
 * @route   GET /api/v1/manage/cars
 * @access  car:read
 */
router.get(
  '/',
  requirePermission(Permissions.CAR_READ),
  carController.listCars
);

// Featured cars – public-like endpoint (no extra params)
router.get(
  '/featured',
  // No permission needed for featured list (could be public), but keep token guard from router.use(verifyToken)
  // If you want to allow unauthenticated, move this route to publicCarRoutes.
  async (req, res, next) => {
    try {
      const limit = parseInt(req.query.limit, 10) || 8;
      // Import Car and CarStatus inside handler to avoid circular deps
      const Car = (await import('./model.js')).default;
      const { CarStatus } = await import('../../constants/appConstants.js');
      const cars = await Car.find({
        status: { $in: [CarStatus.AVAILABLE, CarStatus.APPROVED_CPO] },
        isActive: true,
      })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();
      return res.json({ success: true, data: cars });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * @route   GET /api/v1/manage/cars/:id
 * @access  car:read
 */
router.get(
  '/:id',
  requirePermission(Permissions.CAR_READ),
  validateParams(objectIdParamSchema),
  carController.getCarById
);

/**
 * @route   PUT /api/v1/manage/cars/:id
 * @access  car:update
 */
router.put(
  '/:id',
  requirePermission(Permissions.CAR_UPDATE),
  validateParams(objectIdParamSchema),
  validate(updateCarSchema),
  carController.updateCar
);

/**
 * @route   PATCH /api/v1/manage/cars/:id/status
 * @access  car:status_change
 */
router.patch(
  '/:id/status',
  requirePermission(Permissions.CAR_STATUS_CHANGE),
  validateParams(objectIdParamSchema),
  validate(statusUpdateSchema),
  carController.updateCarStatus
);

/**
 * @route   POST /api/v1/manage/cars/:id/images
 * @access  car:image_manage
 * @files   images[] (up to 10 per request)
 */
router.post(
  '/:id/images',
  requirePermission(Permissions.CAR_IMAGE_MANAGE),
  validateParams(objectIdParamSchema),
  uploadMultiple(10),
  requireFile,
  carController.uploadImages
);

/**
 * @route   DELETE /api/v1/manage/cars/:id/images/:imageId
 * @access  car:image_manage
 */
router.delete(
  '/:id/images/:imageId',
  requirePermission(Permissions.CAR_IMAGE_MANAGE),
  validateParams(imageParamsSchema),
  carController.deleteImage
);

/**
 * @route   DELETE /api/v1/manage/cars/:id
 * @access  Admin only (car:delete is Admin-only by ROLE_PERMISSIONS)
 */
router.delete(
  '/:id',
  requireAdmin,
  validateParams(objectIdParamSchema),
  carController.softDeleteCar
);

export default router;

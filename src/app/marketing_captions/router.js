/**
 * @file marketing_captions/router.js
 * @description Caption suggestions for social posts, for staff.
 * Mounted under /api/v1/marketing.
 *
 * Ref: KAN-68
 */

import { Router } from 'express';
import * as captionController from './controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { createDailyCaptionLimiter } from '../../middlewares/rateLimiters.js';
import { validate } from '../../middlewares/validateMiddleware.js';
import { Roles } from '../../constants/appConstants.js';
import {
  captionSchema,
} from './validator.js';

const router = Router();

/**
 * @route   POST /api/v1/marketing/caption
 * @access  Admin, Sales staff
 * @desc    Suggests captions for a Facebook/Zalo post about one vehicle.
 *          Only MANAGER and SALES_STAFF: inspectors have no marketing duties.
 */
router.post(
  '/caption',
  verifyToken,
  requireRole(Roles.MANAGER, Roles.SALES_STAFF),
  createDailyCaptionLimiter(),
  validate(captionSchema),
  captionController.suggestCaption,
);

export default router;

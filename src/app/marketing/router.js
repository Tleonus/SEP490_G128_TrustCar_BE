/**
 * @file src/app/marketing/router.js
 * @description Marketing tooling for staff: caption suggestions for social posts,
 *              and publishing a vehicle post to the configured Facebook Page.
 * Mounted under /api/v1/marketing.
 *
 * Ref: KAN-68 (caption), KAN-91 (Facebook Graph publish)
 */

import { captionSchema, facebookPublishSchema } from './validator.js';
import { Router } from 'express';
import * as captionController from './caption.controller.js';
import * as facebookPublishController from './facebook.controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { createDailyCaptionLimiter, createDailyPublishLimiter } from '../../middlewares/rateLimiters.js';
import { validate } from '../../middlewares/validateMiddleware.js';
import { Roles } from '../../constants/appConstants.js';

const router = Router();

/**
 * @route   POST /api/v1/marketing/caption
 * @access  Admin, Sales staff
 * @desc    Suggests captions for a Facebook/Zalo post about one vehicle.
 *          Only ADMIN and SALES_STAFF: inspectors have no marketing duties.
 */
router.post(
  '/caption',
  verifyToken,
  requireRole(Roles.ADMIN, Roles.SALES_STAFF),
  createDailyCaptionLimiter(),
  validate(captionSchema),
  captionController.suggestCaption,
);

/**
 * @route   POST /api/v1/marketing/facebook/publish
 * @access  Admin
 * @desc    Đăng ảnh + caption đã chọn lên Facebook Page qua Graph API (KAN-91).
 *          Chỉ ADMIN: đây là bài đăng thật, công khai ngay trên Page của showroom.
 *          Thiếu cấu hình Page token → 503 FACEBOOK_NOT_CONFIGURED, không giả lập thành công.
 */
router.post(
  '/facebook/publish',
  verifyToken,
  requireRole(Roles.ADMIN),
  createDailyPublishLimiter(),
  validate(facebookPublishSchema),
  facebookPublishController.publishCarPost,
);

export default router;

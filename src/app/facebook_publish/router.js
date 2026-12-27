/**
 * @file facebook_publish/router.js
 * @description Publishes a vehicle post to the configured Facebook Page.
 * Mounted under /api/v1/marketing. Ref: KAN-91
 */

import { Router } from 'express';
import * as facebookPublishController from './controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { createDailyPublishLimiter } from '../../middlewares/rateLimiters.js';
import { validate } from '../../middlewares/validateMiddleware.js';
import { Roles } from '../../constants/appConstants.js';
import { facebookPublishSchema } from './validator.js';

const router = Router();

/**
 * @route   POST /api/v1/marketing/facebook/publish
 * @access  Admin
 * @desc    Đăng ảnh + caption đã chọn lên Facebook Page qua Graph API (KAN-91).
 *          Chỉ MANAGER: đây là bài đăng thật, công khai ngay trên Page của showroom.
 *          Thiếu cấu hình Page token → 503 FACEBOOK_NOT_CONFIGURED, không giả lập thành công.
 */
router.post(
  '/facebook/publish',
  verifyToken,
  requireRole(Roles.MANAGER),
  createDailyPublishLimiter(),
  validate(facebookPublishSchema),
  facebookPublishController.publishCarPost,
);

export default router;

/**
 * @file vnpay/router.js
 * @description KAN-99 — VNPay payment routes, mounted under /api/v1/deposits BEFORE
 * deposits/router.js so its "/:id" never captures the static vnpay paths.
 */

import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as vnpayController from './controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { validateParams } from '../../middlewares/validateMiddleware.js';
import { Roles } from '../../constants/appConstants.js';
import { idParamSchema } from '../deposits/validator.js';

const router = Router();

const STAFF = [Roles.MANAGER, Roles.SALES_STAFF];

// KAN-99: throttle VNPay URL generation per user (5/min). Sandbox regenerates the
// URL quickly on each retry, but anything higher than 5/min is abuse.
const vnpayUrlLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `vnpay-url:${req.userId}`,
  message: {
    success: false,
    code: 'RATE_LIMIT_EXCEEDED',
    message: 'Bạn tạo liên kết thanh toán quá nhiều lần trong 1 phút. Vui lòng thử lại.',
  },
});

router.get('/vnpay-ipn', vnpayController.vnpayIpn);
router.get('/vnpay-return', vnpayController.vnpayReturn);
router.get('/vnpay-policy', vnpayController.getVnpayPolicy);

router.post(
  '/:id/vnpay-url',
  verifyToken,
  requireRole(Roles.CUSTOMER, ...STAFF),
  vnpayUrlLimiter,
  validateParams(idParamSchema),
  vnpayController.createVnpayUrl,
);

export default router;

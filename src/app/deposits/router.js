/**
 * @file src/app/deposits/router.js
 * @description KAN-22 – Car Deposit & Online Hold routes, mounted at /api/v1/deposits.
 *
 *   GET    /cars/:carKey/hold-status  public (optionalAuth)  – car state + countdown data (serverTime)
 *   POST   /                          CUSTOMER               – place a deposit / hold
 *   GET    /me                        CUSTOMER               – my deposit history
 *   GET    /                          ADMIN, SALES_STAFF     – list deposits (filter by car/user/status…)
 *   GET    /vnpay-ipn                 public (VNPay server)  – IPN webhook from VNPay (KAN-99)
 *   GET    /vnpay-return              public (browser)       – browser redirect back from VNPay (KAN-99)
 *   GET    /vnpay-policy              public                 – FE-safe VNPay policy summary (KAN-99)
 *   GET    /:id                       owner or staff         – deposit detail
 *   POST   /:id/vnpay-url             owner or staff         – build signed VNPay payment URL (KAN-99)
 *   PATCH  /:id/cancel                owner (unpaid) / staff – cancel the hold, car → AVAILABLE
 *   PATCH  /:id/confirm-payment       ADMIN, SALES_STAFF     – deposit money received
 *   PATCH  /:id/complete              ADMIN, SALES_STAFF     – full payment received, car → SOLD
 *   PATCH  /:id/refund                ADMIN                  – record refund of a paid deposit
 *
 * Registration (one line in src/routes/index.js – see docs/KAN-22-deposit-integration.md):
 *   router.use('/deposits', depositRoutes);
 */

import {
  createDepositSchema,
  cancelSchema,
  paymentSchema,
  refundSchema,
  idParamSchema,
  carKeyParamSchema,
  myListQuerySchema,
  staffListQuerySchema,
} from './validator.js';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as depositController from './controller.js';
import * as vnpayController from '../vnpay/controller.js';
import { verifyToken, optionalAuth } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { validate, validateQuery, validateParams } from '../../middlewares/validateMiddleware.js';
import { Roles } from '../../constants/appConstants.js';

const router = Router();

const STAFF = [Roles.ADMIN, Roles.SALES_STAFF];

// Extra throttle on the create endpoint (runs after verifyToken, so req.userId is set).
const createDepositLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `deposit:${req.userId}`,
  message: { success: false, code: 'RATE_LIMIT_EXCEEDED', message: 'Bạn thao tác đặt cọc quá nhiều lần. Vui lòng thử lại sau.' },
});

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

// ── Routes ────────────────────────────────────────────────────────────────

router.get('/cars/:carKey/hold-status', optionalAuth, validateParams(carKeyParamSchema), depositController.getCarHoldStatus);

// ── KAN-99 VNPay endpoints (static paths BEFORE /:id to avoid shadowing) ──
router.get('/vnpay-ipn', vnpayController.vnpayIpn);
router.get('/vnpay-return', vnpayController.vnpayReturn);
router.get('/vnpay-policy', vnpayController.getVnpayPolicy);

router.post(
  '/',
  verifyToken,
  requireRole(Roles.CUSTOMER),
  createDepositLimiter,
  validate(createDepositSchema),
  depositController.createDeposit,
);

router.get('/me', verifyToken, requireRole(Roles.CUSTOMER), validateQuery(myListQuerySchema), depositController.listMyDeposits);

router.get('/', verifyToken, requireRole(...STAFF), validateQuery(staffListQuerySchema), depositController.listDeposits);

router.get('/:id', verifyToken, requireRole(Roles.CUSTOMER, ...STAFF), validateParams(idParamSchema), depositController.getDeposit);

router.post(
  '/:id/vnpay-url',
  verifyToken,
  requireRole(Roles.CUSTOMER, ...STAFF),
  vnpayUrlLimiter,
  validateParams(idParamSchema),
  vnpayController.createVnpayUrl,
);

router.patch(
  '/:id/cancel',
  verifyToken,
  requireRole(Roles.CUSTOMER, ...STAFF),
  validateParams(idParamSchema),
  validate(cancelSchema),
  depositController.cancelDeposit,
);

router.patch(
  '/:id/confirm-payment',
  verifyToken,
  requireRole(...STAFF),
  validateParams(idParamSchema),
  validate(paymentSchema),
  depositController.confirmDepositPayment,
);

router.patch(
  '/:id/complete',
  verifyToken,
  requireRole(...STAFF),
  validateParams(idParamSchema),
  validate(paymentSchema),
  depositController.completeDeposit,
);

router.patch(
  '/:id/refund',
  verifyToken,
  requireRole(Roles.ADMIN),
  validateParams(idParamSchema),
  validate(refundSchema),
  depositController.refundDeposit,
);

export default router;

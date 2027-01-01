/**
 * @file deposits/router.js
 * @description KAN-22 – Car Deposit & Online Hold routes, mounted at /api/v1/deposits.
 *
 *   GET    /cars/:carKey/hold-status  public (optionalAuth)  – car state + countdown data (serverTime)
 *   POST   /                          CUSTOMER               – place a deposit / hold
 *   GET    /me                        CUSTOMER               – my deposit history
 *   GET    /                          MANAGER, SALES_STAFF     – list deposits (filter by car/user/status…)
 *   GET    /vnpay-ipn                 public (VNPay server)  – IPN webhook from VNPay (KAN-99)
 *   GET    /vnpay-return              public (browser)       – browser redirect back from VNPay (KAN-99)
 *   GET    /vnpay-policy              public                 – FE-safe VNPay policy summary (KAN-99)
 *   GET    /:id                       owner or staff         – deposit detail
 *   POST   /:id/vnpay-url             owner or staff         – build signed VNPay payment URL (KAN-99)
 *   PATCH  /:id/cancel                owner (unpaid) / staff – cancel the hold, car → AVAILABLE
 *   PATCH  /:id/confirm-payment       MANAGER, SALES_STAFF     – deposit money received
 *   PATCH  /:id/complete              MANAGER, SALES_STAFF     – full payment received, car → SOLD
 *   PATCH  /:id/refund                MANAGER                  – record refund of a paid deposit
 *
 * Registration (one line in src/app/router.js – see docs/KAN-22-deposit-integration.md):
 *   router.use('/deposits', depositRoutes);
 */

import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as depositController from './controller.js';
import { verifyToken, optionalAuth } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { validate, validateQuery, validateParams } from '../../middlewares/validateMiddleware.js';
import { Roles } from '../../constants/appConstants.js';
import {
  createDepositSchema,
  cancelSchema,
  confirmPaymentSchema,
  paymentSchema,
  refundSchema,
  idParamSchema,
  carKeyParamSchema,
  myListQuerySchema,
  staffListQuerySchema,
} from './validator.js';

const router = Router();

const STAFF = [Roles.MANAGER, Roles.SALES_STAFF];
// Extra throttle on the create endpoint (runs after verifyToken, so req.userId is set).
const createDepositLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `deposit:${req.userId}`,
  message: { success: false, code: 'RATE_LIMIT_EXCEEDED', message: 'Bạn thao tác đặt cọc quá nhiều lần. Vui lòng thử lại sau.' },
});

// ── Routes ────────────────────────────────────────────────────────────────

router.get('/cars/:carKey/hold-status', optionalAuth, validateParams(carKeyParamSchema), depositController.getCarHoldStatus);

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
  validate(confirmPaymentSchema),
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
  requireRole(Roles.MANAGER),
  validateParams(idParamSchema),
  validate(refundSchema),
  depositController.refundDeposit,
);

export default router;

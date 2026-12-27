/**
 * @file customer_purchases/router.js
 * @description Staff purchase-proposal route (/api/v1/staff/customer-cpo).
 */

import { Router } from 'express';
import { Permissions, StaffRoles } from '../../constants/appConstants.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requirePermission, requireRole } from '../../middlewares/roleMiddleware.js';
import { createPurchaseProposalController, respondError } from './controller.js';
import { getRuntimeApplication } from './service.js';

/** @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-017 */
export function createPurchaseProposalRouter({ auth, getApplication }) {
  const router = Router();
  const controller = createPurchaseProposalController({ getApplication });
  router.post('/purchase-proposals', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  }, auth, requireRole(...StaffRoles), requirePermission(Permissions.CUSTOMER_CPO_PURCHASE_PROPOSAL),
  controller.createProposal);
  router.use(respondError);
  return router;
}

export default createPurchaseProposalRouter({ auth: verifyToken, getApplication: getRuntimeApplication });

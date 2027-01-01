/**
 * @file staff_purchase_requests/router.js
 * @description Staff purchase routes (/api/v1/staff/purchase-requests, SALES_STAFF and MANAGER).
 */

import { Router } from 'express';
import { Roles } from '../../constants/appConstants.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { PURCHASE_STAFF_ROLES } from '../../helpers/purchase_requests/usecases/staffActions.js';
import { noStore } from '../../utils/httpHandlers.js';
import { respondError } from '../customer_purchase_requests/controller.js';
import { createValuationUploadMiddleware } from '../customer_valuations/router.js';
import { createStaffPurchaseController } from './controller.js';
import { getRuntimeApplication } from './service.js';

/** @ears .sdd/features/car-purchase/SPEC.md#NFR-001 */
export function createStaffPurchaseRouter({ auth, getApplication }) {
  const router = Router();
  const controller = createStaffPurchaseController({ getApplication });
  router.use(noStore, auth, requireRole(...PURCHASE_STAFF_ROLES), controller.attachApplication);
  router.post('/', controller.create);
  router.get('/', controller.list);
  router.get('/:id', controller.get);
  router.post('/:id/confirm', controller.confirm);
  router.post('/:id/cancel', controller.cancel);
  router.patch('/:id/assignee', requireRole(Roles.MANAGER), controller.reassign);
  router.post('/:id/policy-slips', createValuationUploadMiddleware(), controller.addPolicySlip);
  router.get('/:id/policy-slips/:slipId', controller.readPolicySlip);
  router.post('/:id/deposit', controller.startDeposit);
  router.use(respondError);
  return router;
}

export default createStaffPurchaseRouter({ auth: verifyToken, getApplication: getRuntimeApplication });

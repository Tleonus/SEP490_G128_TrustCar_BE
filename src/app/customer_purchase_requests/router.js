/**
 * @file customer_purchase_requests/router.js
 * @description Customer purchase routes (/api/v1/customer/purchase-requests, CUSTOMER only).
 */

import { Router } from 'express';
import { Roles } from '../../constants/appConstants.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { noStore } from '../../utils/httpHandlers.js';
import { createCustomerPurchaseController, respondError } from './controller.js';
import { getRuntimeApplication } from './service.js';

/** @ears .sdd/features/car-purchase/SPEC.md#NFR-001 */
export function createCustomerPurchaseRouter({ auth, getApplication }) {
  const router = Router();
  const controller = createCustomerPurchaseController({ getApplication });
  router.use(noStore, auth, requireRole(Roles.CUSTOMER), controller.attachApplication);
  router.post('/', controller.submit);
  router.get('/', controller.list);
  router.get('/:id', controller.get);
  router.post('/:id/deposit', controller.startDeposit);
  router.post('/:id/no-deposit', controller.skipDeposit);
  router.post('/:id/cancel', controller.cancel);
  router.use(respondError);
  return router;
}

export default createCustomerPurchaseRouter({ auth: verifyToken, getApplication: getRuntimeApplication });

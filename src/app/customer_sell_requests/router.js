/**
 * @file customer_sell_requests/router.js
 * @description Customer sell-request routes (/api/v1/customer/sell-requests, CUSTOMER only).
 */

import { Router } from 'express';
import { Roles } from '../../constants/appConstants.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { createCustomerSellRequestController, noStore, respondError } from './controller.js';
import { getRuntimeApplication } from './service.js';

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-028
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-056
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-119
 */
export function createCustomerSellRequestRouter({ auth, getApplication }) {
  const router = Router();
  const controller = createCustomerSellRequestController({ getApplication });
  router.use(noStore, auth, requireRole(Roles.CUSTOMER), controller.attachApplication);
  router.post('/', controller.submit);
  router.get('/', controller.list);
  router.get('/:id', controller.get);
  router.post('/:id/accept', controller.accept);
  router.patch('/:id/visit', controller.reschedule);
  router.post('/:id/decision', controller.decide);
  router.get('/:id/inspection/photos/:photoId', controller.readInspectionPhoto);
  router.get('/:id/handover/photos/:photoId', controller.readHandoverPhoto);
  router.post('/:id/withdraw', controller.withdraw);
  router.use(respondError);
  return router;
}

export default createCustomerSellRequestRouter({ auth: verifyToken, getApplication: getRuntimeApplication });

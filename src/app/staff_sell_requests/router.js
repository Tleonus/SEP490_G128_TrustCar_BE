/**
 * @file staff_sell_requests/router.js
 * @description Staff sell-request routes (/api/v1/staff/sell-requests). INSPECTOR_STAFF and
 * MANAGER process requests, SALES_STAFF only reads, DELIVERY_STAFF has no access.
 */

import { Router } from 'express';
import { Roles } from '../../constants/appConstants.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { SELL_REQUEST_HANDLER_ROLES } from '../../helpers/sell_requests/usecases/staffActions.js';
import { noStore, respondError } from '../customer_sell_requests/controller.js';
import { createStaffSellRequestController } from './controller.js';
import { getRuntimeApplication } from './service.js';

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-029 */
export function createStaffSellRequestRouter({ auth, getApplication }) {
  const router = Router();
  const controller = createStaffSellRequestController({ getApplication });
  const handlers = requireRole(...SELL_REQUEST_HANDLER_ROLES);
  router.use(noStore, auth, requireRole(...SELL_REQUEST_HANDLER_ROLES, Roles.SALES_STAFF));
  router.get('/', controller.attachApplication, controller.list);
  router.get('/:id', controller.attachApplication, controller.get);
  router.get('/:id/evidence/:evidenceId', controller.attachApplication, controller.readEvidence);
  router.post('/:id/claim', handlers, controller.attachApplication, controller.claim);
  router.patch('/:id/assignee', requireRole(Roles.MANAGER), controller.attachApplication, controller.reassign);
  router.put('/:id/review', handlers, controller.attachApplication, controller.saveReview);
  router.post('/:id/quote', handlers, controller.attachApplication, controller.quote);
  router.post('/:id/reject', handlers, controller.attachApplication, controller.reject);
  router.use(respondError);
  return router;
}

export default createStaffSellRequestRouter({ auth: verifyToken, getApplication: getRuntimeApplication });

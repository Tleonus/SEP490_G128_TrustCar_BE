/**
 * @file staff_sell_requests/decisionRoutes.js
 * @description Routes for the answer a customer signs at the showroom.
 */

import { Roles } from '../../constants/appConstants.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { createValuationUploadMiddleware } from '../customer_valuations/router.js';

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-185
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-191
 */
export function addDecisionRoutes(router, controller, handlers) {
  const slips = '/:id/decision/slips';
  router.post(slips, handlers, controller.attachApplication, createValuationUploadMiddleware(), controller.addDecisionSlip);
  router.get(`${slips}/:photoId`, handlers, controller.attachApplication, controller.readDecisionSlip);
  router.delete(`${slips}/:photoId`, handlers, controller.attachApplication, controller.removeDecisionSlip);
  router.post('/:id/decision', handlers, controller.attachApplication, controller.recordDecision);
  router.post('/:id/decision/cancel', requireRole(Roles.MANAGER), controller.attachApplication, controller.cancelDecision);
}

/**
 * @file staff_sell_requests/handoverRoutes.js
 * @description Routes of the handover record under /api/v1/staff/sell-requests/:id. DELIVERY_STAFF
 * and MANAGER write it, SALES_STAFF reads the files; the use cases limit each to their requests.
 */

import { Roles } from '../../constants/appConstants.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { HANDOVER_HANDLER_ROLES } from '../../helpers/sell_requests/usecases/staffShared.js';
import { createValuationUploadMiddleware } from '../customer_valuations/router.js';

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-099
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-107
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-121
 */
export function addHandoverRoutes(router, controller) {
  const receivers = [requireRole(...HANDOVER_HANDLER_ROLES), controller.attachApplication];
  const readers = [requireRole(...HANDOVER_HANDLER_ROLES, Roles.SALES_STAFF), controller.attachApplication];
  const manager = [requireRole(Roles.MANAGER), controller.attachApplication];
  const handover = '/:id/handover';
  router.post(`${handover}/claim`, receivers, controller.claimHandover);
  router.patch(`${handover}/assignee`, manager, controller.reassignHandover);
  router.put(handover, receivers, controller.saveHandover);
  router.post(`${handover}/photos`, receivers, createValuationUploadMiddleware(), controller.addHandoverPhoto);
  router.get(`${handover}/photos/:photoId`, readers, controller.readHandoverPhoto);
  router.delete(`${handover}/photos/:photoId`, receivers, controller.removeHandoverPhoto);
  router.get(`${handover}/print`, receivers, controller.printHandover);
  router.post(`${handover}/pages`, receivers, createValuationUploadMiddleware(), controller.addHandoverPage);
  router.get(`${handover}/pages/:pageId`, readers, controller.readHandoverPage);
  router.delete(`${handover}/pages/:pageId`, receivers, controller.removeHandoverPage);
  router.post(`${handover}/submit`, receivers, controller.submitHandover);
  router.post(`${handover}/approval`, manager, controller.approveHandover);
  router.post(`${handover}/rejection`, manager, controller.rejectHandover);
}

/**
 * @file staff_sell_requests/contractRoutes.js
 * @description Consignment contract routes under /api/v1/staff/sell-requests/:id. SALES_STAFF and
 * MANAGER may enter; the use cases limit a salesperson to the contracts they handle.
 */

import { Roles } from '../../constants/appConstants.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { CONTRACT_HANDLER_ROLES } from '../../helpers/sell_requests/usecases/staffShared.js';
import { createValuationUploadMiddleware } from '../customer_valuations/router.js';

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-072
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-086
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-098
 */
export function addContractRoutes(router, controller) {
  const sales = [requireRole(...CONTRACT_HANDLER_ROLES), controller.attachApplication];
  const manager = [requireRole(Roles.MANAGER), controller.attachApplication];
  const contract = '/:id/contract';
  router.post(`${contract}/claim`, sales, controller.claimContract);
  router.patch(`${contract}/assignee`, manager, controller.reassignContract);
  router.put(contract, sales, controller.saveContract);
  router.post(`${contract}/submit`, sales, controller.submitContract);
  router.post(`${contract}/approval`, manager, controller.approveContract);
  router.post(`${contract}/rejection`, manager, controller.rejectContract);
  router.post(`${contract}/reopen`, sales, controller.reopenContract);
  router.get(`${contract}/print`, sales, controller.printContract);
  router.post(`${contract}/pages`, sales, createValuationUploadMiddleware(), controller.addContractPage);
  router.get(`${contract}/pages/:pageId`, sales, controller.readContractPage);
  router.delete(`${contract}/pages/:pageId`, sales, controller.removeContractPage);
  router.post(`${contract}/signature`, sales, controller.signContract);
  router.post(`${contract}/stop`, sales, controller.stopContract);
  router.post('/:id/payment', sales, controller.recordPayment);
  router.post('/:id/payment/void', manager, controller.voidPayment);
}

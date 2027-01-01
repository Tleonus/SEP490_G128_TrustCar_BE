/**
 * @file staff_sell_requests/router.js
 * @description Staff sell-request routes (/api/v1/staff/sell-requests). INSPECTOR_STAFF and
 * MANAGER process requests, only MANAGER decides to buy, SALES_STAFF and MANAGER handle consignment
 * contracts, DELIVERY_STAFF and MANAGER take consigned cars in.
 */

import { Router } from 'express';
import { Roles } from '../../constants/appConstants.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { SELL_REQUEST_HANDLER_ROLES } from '../../helpers/sell_requests/usecases/staffShared.js';
import { noStore, respondError } from '../customer_sell_requests/controller.js';
import { createValuationUploadMiddleware } from '../customer_valuations/router.js';
import { addContractRoutes } from './contractRoutes.js';
import { addDecisionRoutes } from './decisionRoutes.js';
import { addHandoverRoutes } from './handoverRoutes.js';
import { createStaffSellRequestController } from './controller.js';
import { getRuntimeApplication } from './service.js';

/**
 * The second appraisal at the showroom and the offer that follows it.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-029
 */
function addInspectionRoutes(router, controller, handlers, readers) {
  const photos = '/:id/inspection/photos';
  router.post('/:id/arrival', handlers, controller.attachApplication, controller.recordArrival);
  router.put('/:id/inspection', handlers, controller.attachApplication, controller.saveInspection);
  router.post('/:id/inspection/delay', handlers, controller.attachApplication, controller.delayInspection);
  router.post(photos, handlers, controller.attachApplication, createValuationUploadMiddleware(), controller.addInspectionPhoto);
  router.get(`${photos}/:photoId`, readers, controller.attachApplication, controller.readInspectionPhoto);
  router.delete(`${photos}/:photoId`, handlers, controller.attachApplication, controller.removeInspectionPhoto);
  router.post('/:id/offer', handlers, controller.attachApplication, controller.offer);
  router.post('/:id/return', handlers, controller.attachApplication, controller.returnCar);
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-064 */
function addPurchaseRoutes(router, controller, handlers) {
  const manager = requireRole(Roles.MANAGER);
  router.post('/:id/purchase-review', handlers, controller.attachApplication, controller.sendPurchase);
  router.post('/:id/purchase-approval', manager, controller.attachApplication, controller.approvePurchase);
  router.post('/:id/purchase-rejection', manager, controller.attachApplication, controller.rejectPurchase);
}

/**
 * DELIVERY_STAFF may only open the list, a request and its handover; everything else keeps its roles.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-029
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-115
 */
export function createStaffSellRequestRouter({ auth, getApplication }) {
  const router = Router();
  const controller = createStaffSellRequestController({ getApplication });
  const handlers = requireRole(...SELL_REQUEST_HANDLER_ROLES);
  const readers = requireRole(...SELL_REQUEST_HANDLER_ROLES, Roles.SALES_STAFF);
  router.use(noStore, auth, requireRole(...SELL_REQUEST_HANDLER_ROLES, Roles.SALES_STAFF, Roles.DELIVERY_STAFF));
  router.get('/', controller.attachApplication, controller.list);
  router.get('/:id', controller.attachApplication, controller.get);
  router.get('/:id/evidence/:evidenceId', readers, controller.attachApplication, controller.readEvidence);
  router.post('/:id/claim', handlers, controller.attachApplication, controller.claim);
  router.patch('/:id/assignee', requireRole(Roles.MANAGER), controller.attachApplication, controller.reassign);
  router.put('/:id/review', handlers, controller.attachApplication, controller.saveReview);
  router.post('/:id/quote', handlers, controller.attachApplication, controller.quote);
  router.post('/:id/reject', handlers, controller.attachApplication, controller.reject);
  addInspectionRoutes(router, controller, handlers, readers);
  addDecisionRoutes(router, controller, handlers);
  addPurchaseRoutes(router, controller, handlers);
  addContractRoutes(router, controller);
  addHandoverRoutes(router, controller);
  router.use(respondError);
  return router;
}

export default createStaffSellRequestRouter({ auth: verifyToken, getApplication: getRuntimeApplication });

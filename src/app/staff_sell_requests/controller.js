/**
 * @file staff_sell_requests/controller.js
 * @description HTTP handlers of the staff sell-request API. No business logic.
 */

import { sellRequestError } from '../../helpers/sell_requests/domain/status.js';
import { createContractHandlers } from './contractController.js';
import { createDecisionHandlers } from './decisionController.js';
import { createHandoverHandlers } from './handoverController.js';
import { guard, handle, idOf, send, sendImage, sendPage } from '../customer_sell_requests/controller.js';
import { photoSizeOf } from '../../utils/photoSize.js';
import {
  arrivalInput, assigneeInput, closeInput, delayInput, evidenceId, inspectionInput, offerInput, photoInput, reviewInput,
  staffListQuery, validate, validateQuery, versionInput,
} from './validator.js';

/** @param {{ getApplication: () => Promise<object> }} dependencies */
export function createStaffSellRequestController({ getApplication }) {
  const attachApplication = guard(async req => {
    req.sellRequestActor = {
      id: String(req.userId), name: req.user.fullName ?? null,
      roles: req.userRoleNames?.length ? req.userRoleNames : [req.user.roleName],
    };
    req.sellRequests = await getApplication();
  });
  const call = (req, method, ...args) => req.sellRequests[method](req.sellRequestActor, ...args);
  const change = (method, schema) => handle(async (req, res) => (
    send(res, await call(req, method, idOf(req), validate(schema, req.body)))
  ));

  return {
    attachApplication,
    list: handle(async (req, res) => {
      const query = validateQuery(staffListQuery, req.query);
      return sendPage(res, await call(req, 'list', query), query);
    }),
    get: handle(async (req, res) => send(res, await call(req, 'get', idOf(req)))),
    readEvidence: handle(async (req, res) => {
      sendImage(res, await call(req, 'readEvidence', idOf(req), validate(evidenceId, req.params.evidenceId), photoSizeOf(req.query)));
    }),
    claim: change('claim', versionInput),
    reassign: change('reassign', assigneeInput),
    saveReview: change('saveReview', reviewInput),
    quote: change('quote', reviewInput),
    reject: change('reject', closeInput),
    recordArrival: handle(async (req, res) => {
      const { arrived, version } = validate(arrivalInput, req.body);
      return send(res, await call(req, arrived ? 'arrive' : 'missVisit', idOf(req), { version }));
    }),
    saveInspection: change('saveInspection', inspectionInput),
    delayInspection: change('delayInspection', delayInput),
    addInspectionPhoto: handle(async (req, res) => {
      const input = validateQuery(photoInput, { ...req.body });
      if (!req.file) throw sellRequestError('VALIDATION_ERROR');
      return send(res, await call(req, 'addInspectionPhoto', idOf(req), { ...input, bytes: req.file.buffer }), 201);
    }),
    removeInspectionPhoto: handle(async (req, res) => {
      const photoId = validate(evidenceId, req.params.photoId);
      return send(res, await call(req, 'removeInspectionPhoto', idOf(req), photoId, validateQuery(versionInput, req.query)));
    }),
    readInspectionPhoto: handle(async (req, res) => {
      sendImage(res, await call(req, 'readInspectionPhoto', idOf(req), validate(evidenceId, req.params.photoId), photoSizeOf(req.query)));
    }),
    offer: change('offer', offerInput),
    returnCar: change('returnCar', closeInput),
    sendPurchase: change('sendPurchase', versionInput),
    approvePurchase: change('approvePurchase', versionInput),
    rejectPurchase: change('rejectPurchase', closeInput),
    ...createDecisionHandlers({ call, change }),
    ...createContractHandlers({ call, change }),
    ...createHandoverHandlers({ call, change }),
  };
}

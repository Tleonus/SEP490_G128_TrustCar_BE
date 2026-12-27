/**
 * @file staff_sell_requests/controller.js
 * @description HTTP handlers of the staff sell-request API. No business logic.
 */

import { guard, handle, idOf, send, sendPage } from '../customer_sell_requests/controller.js';
import {
  assigneeInput, closeInput, evidenceId, reviewInput, staffListQuery, validate, validateQuery, versionInput,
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
      const { bytes, contentType } = await call(req, 'readEvidence', idOf(req), validate(evidenceId, req.params.evidenceId));
      res.type(contentType).set('X-Content-Type-Options', 'nosniff').send(bytes);
    }),
    claim: change('claim', versionInput),
    reassign: change('reassign', assigneeInput),
    saveReview: change('saveReview', reviewInput),
    quote: change('quote', reviewInput),
    reject: change('reject', closeInput),
  };
}

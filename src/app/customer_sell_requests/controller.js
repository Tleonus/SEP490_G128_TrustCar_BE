/**
 * @file customer_sell_requests/controller.js
 * @description HTTP handlers of the customer's sell requests, plus the response helpers the
 * staff API shares. No business logic.
 */

import { buildPaginationMeta, sendError, sendPaginated, sendSuccess } from '../../utils/apiResponse.js';
import { photoSizeOf } from '../../utils/photoSize.js';
import { isSellRequestErrorCode, sellRequestError } from '../../helpers/sell_requests/domain/status.js';
import {
  acceptInput, closeInput, decisionInput, editInput, evidenceId, listQuery, readInput, reappraisalInput, requestId, revisionInput,
  submitInput, validate, validateQuery, visitInput,
} from './validator.js';

export const handle = action => (req, res, next) => Promise.resolve().then(() => action(req, res)).catch(next);
export const send = (res, data, status = 200) => sendSuccess(res, status, 'OK', data);
export const sendPage = (res, { items, total }, { page, limit }) => (
  sendPaginated(res, 'OK', items, buildPaginationMeta(total, page, limit))
);

/** An id that cannot exist gets the same answer as one that does not. */
export function idOf(req) {
  if (requestId.validate(req.params.id).error) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
  return req.params.id;
}

export function sendImage(res, { bytes, contentType }) {
  res.type(contentType).set('X-Content-Type-Options', 'nosniff').send(bytes);
}

/** Runs a check, then hands over to the next middleware. */
export const guard = check => (req, _res, next) => Promise.resolve().then(() => check(req)).then(() => next(), next);

export function noStore(_req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  next();
}

/** Sign-in and role errors keep their existing codes; anything unknown hides its cause. */
export function respondError(error, _req, res, next) {
  if (res.headersSent) return next(error);
  if (isSellRequestErrorCode(error?.code)) {
    const { statusCode, message, code } = sellRequestError(error.code);
    return sendError(res, statusCode, message, code, error.errors ?? null);
  }
  if (error?.statusCode === 401 || error?.statusCode === 403) return next(error);
  console.error(`Sell request failed: ${error?.name ?? 'Error'} ${error?.code ?? ''}`.trim());
  const { statusCode, message, code } = sellRequestError('SELL_REQUEST_UNAVAILABLE');
  return sendError(res, statusCode, message, code);
}

/** @param {{ getApplication: () => Promise<object> }} dependencies */
export function createCustomerSellRequestController({ getApplication }) {
  /** The owner comes only from the verified account, never from the request. */
  const attachApplication = guard(async req => {
    const customer = req.user?.customer;
    if (!req.userId || !customer) throw sellRequestError('FORBIDDEN');
    req.sellRequestActor = { id: String(req.userId), customerId: String(customer._id ?? customer) };
    req.sellRequests = await getApplication();
  });
  const call = (req, method, ...args) => req.sellRequests[method](req.sellRequestActor, ...args);

  return {
    attachApplication,
    submit: handle(async (req, res) => send(res, await call(req, 'submit', validate(submitInput, req.body)), 201)),
    list: handle(async (req, res) => {
      const paging = validateQuery(listQuery, req.query);
      return sendPage(res, await call(req, 'list', paging), paging);
    }),
    get: handle(async (req, res) => send(res, await call(req, 'get', idOf(req)))),
    edit: handle(async (req, res) => send(res, await call(req, 'edit', idOf(req), validate(editInput, req.body)))),
    openRevision: handle(async (req, res) => send(res, await call(req, 'openRevision', idOf(req), validate(revisionInput, req.body)))),
    requestReappraisal: handle(async (req, res) => (
      send(res, await call(req, 'requestReappraisal', idOf(req), validate(reappraisalInput, req.body)))
    )),
    notifications: handle(async (req, res) => send(res, await call(req, 'notifications'))),
    readNotifications: handle(async (req, res) => send(res, await call(req, 'readNotifications', validate(readInput, req.body)))),
    accept: handle(async (req, res) => send(res, await call(req, 'accept', idOf(req), validate(acceptInput, req.body)))),
    reschedule: handle(async (req, res) => (
      send(res, await call(req, 'reschedule', idOf(req), validate(visitInput, req.body)))
    )),
    decide: handle(async (req, res) => send(res, await call(req, 'decide', idOf(req), validate(decisionInput, req.body)))),
    readInspectionPhoto: handle(async (req, res) => (
      sendImage(res, await call(req, 'readInspectionPhoto', idOf(req), validate(evidenceId, req.params.photoId), photoSizeOf(req.query)))
    )),
    readDecisionSlip: handle(async (req, res) => (
      sendImage(res, await call(req, 'readDecisionSlip', idOf(req), validate(evidenceId, req.params.photoId), photoSizeOf(req.query)))
    )),
    readHandoverPhoto: handle(async (req, res) => (
      sendImage(res, await call(req, 'readHandoverPhoto', idOf(req), validate(evidenceId, req.params.photoId), photoSizeOf(req.query)))
    )),
    withdraw: handle(async (req, res) => send(res, await call(req, 'withdraw', idOf(req), validate(closeInput, req.body)))),
  };
}

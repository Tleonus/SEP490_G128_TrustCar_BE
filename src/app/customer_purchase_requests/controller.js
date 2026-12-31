/**
 * @file customer_purchase_requests/controller.js
 * @description HTTP handlers of the customer's purchase requests, plus the helpers the staff API
 * shares. No business logic.
 */

import { AppError, buildPaginationMeta, sendError, sendPaginated, sendSuccess } from '../../utils/apiResponse.js';
import { purchaseError } from '../../helpers/purchase_requests/domain/status.js';
import {
  cancelInput, depositInput, listQuery, requestId, submitInput, validate, validateQuery, versionInput,
} from './validator.js';

export const handle = action => (req, res, next) => Promise.resolve().then(() => action(req, res)).catch(next);
export const send = (res, data, status = 200) => sendSuccess(res, status, 'OK', data);
export const sendPage = (res, { items, total }, { page, limit }) => (
  sendPaginated(res, 'OK', items, buildPaginationMeta(total, page, limit))
);
/** The same reference sent twice answers 200 with the request that already exists. */
export const sendCreated = (res, { created, request }) => send(res, request, created ? 201 : 200);

/** An id that cannot exist gets the same answer as one that does not. */
export function idOf(req) {
  if (requestId.validate(req.params.id).error) throw purchaseError('PURCHASE_NOT_FOUND');
  return req.params.id;
}

/** Runs a check, then hands over to the next middleware. */
export const guard = check => (req, _res, next) => Promise.resolve().then(() => check(req)).then(() => next(), next);

export function noStore(_req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  next();
}

/**
 * Known errors keep their code; anything else hides its cause. Phone numbers and prices may be in
 * an error's text, so only its name reaches the log.
 * @ears .sdd/features/car-purchase/SPEC.md#NFR-002
 */
export function respondError(error, _req, res, next) {
  if (res.headersSent || error instanceof AppError) return next(error);
  if (error?.code === 'VALIDATION_ERROR') {
    const known = purchaseError('VALIDATION_ERROR');
    return sendError(res, known.statusCode, known.message, known.code, null);
  }
  console.error(`Purchase request failed: ${error?.name ?? 'Error'} ${error?.code ?? ''}`.trim());
  const { statusCode, message, code } = purchaseError('PURCHASE_UNAVAILABLE');
  return sendError(res, statusCode, message, code);
}

/** @param {{ getApplication: () => Promise<object> }} dependencies */
export function createCustomerPurchaseController({ getApplication }) {
  /** The owner comes only from the verified account, never from the request. */
  const attachApplication = guard(async req => {
    const customer = req.user?.customer;
    if (!req.userId || !customer) throw purchaseError('FORBIDDEN');
    const customerId = String(customer._id ?? customer);
    req.purchaseActor = {
      id: String(req.userId), name: req.user.fullName ?? null, role: 'CUSTOMER', customerId,
      user: { _id: req.userId, customer: customerId, email: req.user.email ?? null },
    };
    req.purchases = await getApplication();
  });
  const call = (req, method, ...args) => req.purchases[method](req.purchaseActor, ...args);
  const change = (method, schema) => handle(async (req, res) => send(res, await call(req, method, idOf(req), validate(schema, req.body))));

  return {
    attachApplication,
    submit: handle(async (req, res) => sendCreated(res, await call(req, 'submit', validate(submitInput, req.body)))),
    list: handle(async (req, res) => {
      const paging = validateQuery(listQuery, req.query);
      return sendPage(res, await call(req, 'list', paging), paging);
    }),
    get: handle(async (req, res) => send(res, await call(req, 'get', idOf(req)))),
    startDeposit: change('startDeposit', depositInput),
    skipDeposit: change('skipDeposit', versionInput),
    cancel: change('cancel', cancelInput),
  };
}

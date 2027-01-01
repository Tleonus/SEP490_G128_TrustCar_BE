/**
 * @file utils/httpHandlers.js
 * @description Small Express helpers shared by the sell-request and purchase-request APIs.
 */

import { buildPaginationMeta, sendPaginated, sendSuccess } from './apiResponse.js';

export const handle = action => (req, res, next) => Promise.resolve().then(() => action(req, res)).catch(next);
export const send = (res, data, status = 200) => sendSuccess(res, status, 'OK', data);
export const sendPage = (res, { items, total }, { page, limit }) => (
  sendPaginated(res, 'OK', items, buildPaginationMeta(total, page, limit))
);

export function sendImage(res, { bytes, contentType }) {
  res.type(contentType).set('X-Content-Type-Options', 'nosniff').send(bytes);
}

/** Runs a check, then hands over to the next middleware. */
export const guard = check => (req, _res, next) => Promise.resolve().then(() => check(req)).then(() => next(), next);

export function noStore(_req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  next();
}

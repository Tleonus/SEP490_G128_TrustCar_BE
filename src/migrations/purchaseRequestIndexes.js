/**
 * @file migrations/purchaseRequestIndexes.js
 * @description Collection and index definitions of purchase requests, plus the deposit index they
 * need. The server only checks that the unique indexes exist; creating them is the job of
 * scripts/setup-purchase-requests.js. The deposit index is not declared on the Mongoose model,
 * because `autoIndex` would then build it when anybody starts the server.
 */

import { matchesDefinition } from './sellRequestIndexes.js';

export const PURCHASE_REQUEST_COLLECTION = 'purchase_requests';

/** One request per customer and reference is guaranteed by `_id`, which is their hash. */
export const PURCHASE_REQUEST_INDEXES = Object.freeze([
  { key: { code: 1 }, options: { name: 'uniq_code', unique: true } },
  {
    key: { ownerId: 1, carId: 1 },
    options: { name: 'uniq_open_customer_car', unique: true, partialFilterExpression: { open: true } },
  },
  { key: { ownerId: 1, createdAt: -1 }, options: { name: 'owner_created' } },
  { key: { status: 1, createdAt: -1 }, options: { name: 'status_created' } },
  { key: { 'handler.id': 1, createdAt: -1 }, options: { name: 'handler_created' } },
  { key: { appointmentId: 1 }, options: { name: 'appointment' } },
  { key: { carId: 1, open: 1 }, options: { name: 'car_open' } },
]);

export const DEPOSIT_PURCHASE_INDEXES = Object.freeze([
  { key: { vnpayTxnRefs: 1 }, options: { name: 'vnpay_txn_refs', sparse: true } },
]);

export const missingFrom = (definitions, existing) => definitions.filter(definition => (
  !existing.some(index => matchesDefinition(index, definition))
));

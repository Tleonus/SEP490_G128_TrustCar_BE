/**
 * @file helpers/sell_requests/domain/offer.js
 * @description Purchase offers made after the second appraisal. An offer never changes once
 * sent; a new price is a new version, and the customer has to answer again.
 */

import { scoreSummary } from './score.js';
import { sellRequestError } from './status.js';

export const MAX_OFFERS = 20;
export const OFFER_NOTICE = 'Showroom chỉ mua sau khi Manager duyệt.';

export const PurchaseStatus = Object.freeze({ PENDING: 'PENDING', REJECTED: 'REJECTED', APPROVED: 'APPROVED' });

export const latestOffer = record => record.offers?.at(-1) ?? null;

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-052
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-061
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-163
 */
export function buildOffer(record, result, { offeredBy, offeredAt }) {
  const version = (latestOffer(record)?.version ?? 0) + 1;
  if (version > MAX_OFFERS) throw sellRequestError('VALIDATION_ERROR');
  const { mileage, priceVnd, note, items } = result;
  const labels = new Map(record.inspection.items.map(({ id, label }) => [id, label]));
  return {
    version, mileage, priceVnd, note, items: items.map(item => ({ ...item, label: labels.get(item.id) })),
    averageScore: scoreSummary(items).averageScore,
    photoIds: record.inspection.photos.map(({ id }) => id), offeredBy, offeredAt,
  };
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-060 */
export function requireLatestOffer(record, offerVersion) {
  if (latestOffer(record)?.version !== offerVersion) throw sellRequestError('OFFER_VERSION_CHANGED');
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-066 */
export function requireOtherApprover(record, actorId) {
  if (latestOffer(record)?.offeredBy.id === actorId) throw sellRequestError('SELF_APPROVAL_NOT_ALLOWED');
}

/**
 * After the customer agreed, staff may only give the car back once the Manager refused this offer.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-067
 */
export function requireRefusedPurchase({ purchase }) {
  if (purchase?.status !== PurchaseStatus.REJECTED) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
}

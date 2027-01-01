/**
 * @file helpers/sell_requests/domain/offer.js
 * @description Purchase offers made after the second appraisal. An offer never changes once
 * sent; a new price is a new version, and the customer has to answer again.
 */

import { scoreSummary } from './score.js';
import { sellRequestError, SellRequestStatus } from './status.js';
import { endOfDayAfter } from './visitTime.js';

export const MAX_OFFERS = 20;
/** Calendar days after the day the offer was sent. */
export const PRICE_HOLD_DAYS = 7;
export const OFFER_NOTICE = 'Showroom chỉ mua sau khi Manager duyệt.';

export const PurchaseStatus = Object.freeze({ PENDING: 'PENDING', REJECTED: 'REJECTED', APPROVED: 'APPROVED' });

export const latestOffer = record => record.offers?.at(-1) ?? null;

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-052
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-061
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-163
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-192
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
    validUntil: endOfDayAfter(Date.parse(offeredAt), PRICE_HOLD_DAYS),
  };
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-060 */
export function requireLatestOffer(record, offerVersion) {
  if (latestOffer(record)?.version !== offerVersion) throw sellRequestError('OFFER_VERSION_CHANGED');
}

/** Offers from before the price was held for a time have no end. */
const isPastHold = ({ validUntil = null }, now) => validUntil !== null && now > Date.parse(validUntil);

/** Once the customer agreed, the price no longer runs out. */
export const isOfferExpired = (record, offer, now) => record.status === SellRequestStatus.OFFERED && isPastHold(offer, now);

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-193
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-194
 */
export function requireValidOffer(offer, now) {
  if (isPastHold(offer, now)) throw sellRequestError('OFFER_EXPIRED');
}

/**
 * Whoever named the price or wrote down the customer's answer cannot also decide to buy.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-066
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-190
 */
export function requireOtherApprover(record, actorId) {
  if ([latestOffer(record)?.offeredBy.id, record.decision?.recordedBy?.id].includes(actorId)) throw sellRequestError('SELF_APPROVAL_NOT_ALLOWED');
}

/**
 * After the customer agreed, staff may only give the car back once the Manager refused this offer.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-067
 */
export function requireRefusedPurchase({ purchase }) {
  if (purchase?.status !== PurchaseStatus.REJECTED) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
}

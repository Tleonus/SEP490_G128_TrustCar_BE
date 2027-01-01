/**
 * @file helpers/sell_requests/domain/decision.js
 * @description The customer's answer to a purchase offer. They give it on the website, or on a
 * paper slip at the showroom that staff photograph and record for them.
 */

import { latestOffer, requireValidOffer } from './offer.js';
import { SellRequestAction, SellRequestStatus, sellRequestError } from './status.js';

const { SELL, CONSIGN, DECLINE_OFFER } = SellRequestAction;
const actions = Object.freeze({ SELL, CONSIGN, DECLINE: DECLINE_OFFER });

export const OFFER_CHOICES = Object.freeze(Object.keys(actions));
export const DECISION_ACTIONS = Object.freeze(Object.values(actions));
export const DecisionChannel = Object.freeze({ WEB: 'WEB', SHOWROOM: 'SHOWROOM' });
export const MAX_SLIPS = 3;

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-057
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-186
 */
export function actionOfChoice(choice) {
  if (!OFFER_CHOICES.includes(choice)) throw sellRequestError('VALIDATION_ERROR');
  return actions[choice];
}

/** Photos of the signed slip for the current price; those of a cancelled answer are kept but no longer count. */
export function currentSlips(record) {
  const version = latestOffer(record)?.version;
  return (record.decisionSlips ?? []).filter(slip => slip.offerVersion === version && !slip.cancelledAt);
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-185 */
export function requireSlipRoom(record) {
  if (currentSlips(record).length >= MAX_SLIPS) throw sellRequestError('VALIDATION_ERROR', ['slips']);
}

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-186
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-187
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-193
 */
export function buildDecision(record, { choice, now, recordedBy = null }) {
  const offer = latestOffer(record);
  if (choice === 'SELL') requireValidOffer(offer, now);
  const base = { choice, offerVersion: offer.version, priceVnd: offer.priceVnd, at: new Date(now).toISOString() };
  if (!recordedBy) return { ...base, channel: DecisionChannel.WEB, slipIds: [] };
  const slipIds = currentSlips(record).map(({ id }) => id);
  if (slipIds.length === 0) throw sellRequestError('DECISION_SLIP_REQUIRED');
  return { ...base, channel: DecisionChannel.SHOWROOM, slipIds, recordedBy };
}

/**
 * Only an answer staff wrote down, and only while nothing was built on it yet.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-191
 */
export function requireCancellable({ status, decision, contract }) {
  const closedByIt = status !== SellRequestStatus.RETURNED || decision?.choice === 'DECLINE';
  if (decision?.channel !== DecisionChannel.SHOWROOM || contract || !closedByIt) {
    throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
  }
}

/** The slips of the cancelled answer stay readable for staff. */
export const cancelSlips = ({ decision, decisionSlips = [] }, at) => decisionSlips.map(slip => (
  decision.slipIds.includes(slip.id) ? { ...slip, cancelledAt: at } : slip
));

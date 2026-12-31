/**
 * @file helpers/sell_requests/views.js
 * @description What each side may see. Views list every returned property, so a new stored field
 * stays private until it is added here.
 */

import { latestQuote, QUOTE_NOTICE } from './domain/quote.js';
import { latestOffer, OFFER_NOTICE } from './domain/offer.js';
import { MAX_REAPPRAISALS, reappraisalsOf } from './domain/reappraisal.js';
import { isOverdue } from './domain/reviewDeadline.js';
import { SellRequestAction } from './domain/status.js';
import { answersOf, assessmentGroups, photoReviewOf, photosOf } from './assessmentView.js';
import { customerHandover, handoverHandlerOf, staffHandover } from './handoverViews.js';
import { contractHandlerOf, customerContract, historyFor, staffContract } from './contractViews.js';

const {
  SAVE_REVIEW, REASSIGN, SAVE_INSPECTION, CHANGE_PHOTOS, SEND_PURCHASE, REJECT_PURCHASE,
  CLAIM_CONTRACT, REASSIGN_CONTRACT, SAVE_CONTRACT, SUBMIT_CONTRACT, REJECT_CONTRACT, REOPEN_CONTRACT,
  CLAIM_HANDOVER, REASSIGN_HANDOVER, SAVE_HANDOVER, SUBMIT_HANDOVER, REJECT_HANDOVER,
} = SellRequestAction;
const internalActions = new Set([
  SAVE_REVIEW, REASSIGN, SAVE_INSPECTION, CHANGE_PHOTOS, SEND_PURCHASE, REJECT_PURCHASE,
  CLAIM_CONTRACT, REASSIGN_CONTRACT, SAVE_CONTRACT, SUBMIT_CONTRACT, REJECT_CONTRACT, REOPEN_CONTRACT,
  CLAIM_HANDOVER, REASSIGN_HANDOVER, SAVE_HANDOVER, SUBMIT_HANDOVER, REJECT_HANDOVER,
]);
const vehicleFields = ['make', 'model', 'variant', 'year', 'mileage'];

const vehicleOf = record => {
  const answers = record.assessmentSnapshot?.submission?.answers ?? {};
  return Object.fromEntries(vehicleFields.map(field => [field, answers[field] ?? null]));
};
const visitOf = ({ visit }) => (visit ? { scheduledAt: visit.scheduledAt } : null);
const itemsOf = items => items.map(({ id, label, score = null, result, note = null }) => ({ id, label, score, result, note }));
const rangeOf = range => ({ minVnd: range?.minVnd ?? null, maxVnd: range?.maxVnd ?? null });

/**
 * Results sent before the showroom named one price keep their range and have no scores.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-159
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-179
 */
const resultOf = ({ version, quotedAt, priceVnd = null, range = null, averageScore = null, scoredCount = 0, needsVisitCount = 0, checklist, note }) => ({
  version, quotedAt, priceVnd, range: range && rangeOf(range), averageScore, scoredCount, needsVisitCount,
  checklist: itemsOf(checklist), note,
});

/** The prices reach staff only: the customer already knows their own. */
const reappraisalOf = (record, view) => {
  const requests = reappraisalsOf(record);
  return { used: requests.length, max: MAX_REAPPRAISALS, requests: requests.map(view) };
};

function summary(record) {
  const { id, code, status, version, receivedAt, updatedAt } = record;
  return { id, code, status, version, receivedAt, updatedAt, vehicle: vehicleOf(record), visit: visitOf(record) };
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-007 */
export const customerSummary = summary;

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-056 */
function customerOffer(record) {
  const offer = latestOffer(record);
  if (!offer) return null;
  const { version, offeredAt, priceVnd, mileage, note, items, photoIds, averageScore = null } = offer;
  const photos = record.inspection.photos.filter(({ id }) => photoIds.includes(id));
  return {
    version, offeredAt, priceVnd, mileage, note, averageScore, notice: OFFER_NOTICE,
    items: itemsOf(items),
    photos: photos.map(({ id, itemId }) => ({ id, itemId })),
  };
}

function decisionOf({ decision }) {
  if (!decision) return null;
  const { choice, offerVersion, priceVnd, at } = decision;
  return { choice, offerVersion, priceVnd, at };
}

/** Everything the Manager needs to decide, without storage paths. */
function inspectionOf({ inspection }) {
  if (!inspection) return null;
  const { arrivedAt, items, draft, photos } = inspection;
  return { arrivedAt, items, draft, photos: photos.map(({ id, itemId }) => ({ id, itemId })) };
}

/**
 * No price suggestion, draft, staff name or internal history reaches the customer.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-007
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-016
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-020
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-142
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-068
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-096
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-159
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-174
 */
export function customerDetail(record) {
  const quote = latestQuote(record);
  return {
    ...summary(record),
    assessmentId: record.input.assessmentId,
    contactPhone: record.input.contactPhone,
    desiredPriceVnd: record.input.desiredPriceVnd,
    reviewDueAt: record.reviewDueAt ?? null,
    reappraisal: reappraisalOf(record, ({ number, reason, at }) => ({ number, reason, at })),
    quote: quote && { ...resultOf(quote), notice: QUOTE_NOTICE },
    offer: customerOffer(record),
    decision: decisionOf(record),
    contract: customerContract(record),
    handover: customerHandover(record),
    closedReason: record.closedReason,
    milestones: record.history.filter(({ action }) => !internalActions.has(action))
      .map(({ at, action, to }) => ({ at, action, status: to })),
  };
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-171 */
export function staffSummary(record, customerName = null, now = Date.now()) {
  return {
    ...summary(record), customerName, assignee: record.assignee, contractHandler: contractHandlerOf(record),
    handoverHandler: handoverHandlerOf(record),
    reviewDueAt: record.reviewDueAt ?? null, overdue: isOverdue(record, now), reappraisalCount: reappraisalsOf(record).length,
  };
}

const draftOf = ({ draft }) => draft && { checklist: itemsOf(draft.checklist), note: draft.note, priceVnd: draft.priceVnd ?? null };

const suggestionOf = ({ valuationSnapshot: saved }) => saved && {
  range: rangeOf(saved.range), asOf: saved.asOf, policyVersion: saved.policyVersion, priceType: saved.priceType ?? null,
};

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-005
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-041
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-063
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-086
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-108
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-132
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-140
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-174
 */
export function staffDetail(record, customerName = null, { withContract = false, withHandover = false, now } = {}) {
  const snapshot = record.assessmentSnapshot;
  return {
    ...staffSummary(record, customerName, now),
    contactPhone: record.input.contactPhone,
    desiredPriceVnd: record.input.desiredPriceVnd,
    assessment: {
      templateKey: snapshot.templateKey, submittedAt: snapshot.submittedAt,
      status: snapshot.submission.assessment.status, score: snapshot.submission.assessment.score ?? null,
      answers: answersOf(snapshot),
      ...assessmentGroups(snapshot),
      ...photosOf(snapshot),
      photoReview: photoReviewOf(snapshot),
    },
    suggestion: suggestionOf(record),
    draft: draftOf(record),
    quotes: record.quotes.map(quote => ({ ...resultOf(quote), quotedBy: quote.quotedBy })),
    reappraisal: reappraisalOf(record, item => ({ ...item })),
    inspection: inspectionOf(record),
    offers: record.offers ?? [],
    decision: decisionOf(record),
    purchase: record.purchase ?? null,
    contract: withContract ? staffContract(record) : null,
    handover: withHandover ? staffHandover(record) : null,
    closedReason: record.closedReason,
    history: historyFor(record, { withContract, withHandover }),
  };
}

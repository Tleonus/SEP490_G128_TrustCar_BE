/**
 * @file helpers/sell_requests/usecases/customerActions.js
 * @description What a customer does with their own sell requests: read, accept a quote and book
 * the visit, move the visit, ask for another first appraisal, answer the purchase offer, stop.
 */

import { approvedHandover } from '../domain/handover.js';
import { nextStatus, SellRequestAction, SellRequestStatus, sellRequestError } from '../domain/status.js';
import { actionOfChoice, buildDecision, currentSlips } from '../domain/decision.js';
import { latestOffer, requireLatestOffer } from '../domain/offer.js';
import { latestQuote, normalizeNote } from '../domain/quote.js';
import { draftFromQuote, nextReappraisal, reappraisalsOf } from '../domain/reappraisal.js';
import { findReviewDueAt } from '../domain/reviewDeadline.js';
import { requireBeforeVisit, resolveVisitTime } from '../domain/visitTime.js';
import { customerDetail, customerSummary } from '../views.js';
import { createNotificationActions } from './notificationActions.js';
import { createRevisionActions } from './revisionActions.js';

const { ACCEPT, REQUEST_REAPPRAISAL, RESCHEDULE, WITHDRAW, DECLINE_OFFER } = SellRequestAction;

/**
 * @param {{ sellRequests: object, drafts?: object, valuations?: object, templates?: object, assessmentMedia?: { remove: Function }, businessHours: () => Promise<object>, inspectionMedia: { read: Function },
 *   handoverMedia: { read: Function }, notify?: Function, now?: () => number }} ports
 */
export function createCustomerSellRequestActions({
  sellRequests, drafts, valuations, templates, assessmentMedia, businessHours, inspectionMedia, handoverMedia, notify = () => {}, purchaseRequests,
  now = Date.now,
}) {
  /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-028 */
  async function readOwned(actor, id) {
    const record = await sellRequests.findByOwner(id, actor.customerId);
    if (!record || record.ownerId !== actor.customerId) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
    return record;
  }

  const requireCurrent = (record, version) => {
    if (record.version !== version) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
  };

  const requireLatestQuote = (record, quoteVersion) => {
    if (latestQuote(record)?.version !== quoteVersion) throw sellRequestError('QUOTE_VERSION_CHANGED');
  };

  const resolveTime = async (visitAt, asOf) => (
    resolveVisitTime(visitAt, { now: asOf, businessHours: await businessHours() })
  );

  function apply(actor, record, action, { set, asOf, reason = null, detail = null }) {
    const to = set.status ?? record.status;
    return sellRequests.updateIfCurrent(record, { set, history: {
      at: new Date(asOf).toISOString(), action, actorId: actor.id, actorName: null, actorRole: 'CUSTOMER',
      from: record.status, to, reason, detail,
    } });
  }

  function saved(record) {
    if (!record) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
    return customerDetail(record, now());
  }

  return {
    ...createNotificationActions({ sellRequests, purchaseRequests, now }),
    ...createRevisionActions({
      drafts, valuations, templates, media: assessmentMedia, businessHours, now, readOwned, requireCurrent, apply,
    }),

    async list(actor, paging) {
      const { items, total } = await sellRequests.listByOwner(actor.customerId, paging);
      return { items: items.map(customerSummary), total };
    },

    async get(actor, id) {
      return customerDetail(await readOwned(actor, id), now());
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-021
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-022
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-023
     */
    async accept(actor, id, { version, quoteVersion, visitAt }) {
      const record = await readOwned(actor, id);
      const status = nextStatus(ACCEPT, record.status);
      // A new quote also raises the record version; tell the customer about the price first.
      requireLatestQuote(record, quoteVersion);
      requireCurrent(record, version);
      const asOf = now();
      const visit = { scheduledAt: await resolveTime(visitAt, asOf) };
      const updated = await apply(actor, record, ACCEPT, {
        set: { status, visit }, asOf, detail: { quoteVersion, visitAt: visit.scheduledAt },
      });
      if (!updated) requireLatestQuote(await readOwned(actor, id), quoteVersion);
      return saved(updated);
    },

    /**
     * The same person looks again, starting from the result they sent; that result stays readable.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-172
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-173
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-174
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-175
     */
    async requestReappraisal(actor, id, { version, quoteVersion, reason, desiredPriceVnd }) {
      const record = await readOwned(actor, id);
      const status = nextStatus(REQUEST_REAPPRAISAL, record.status);
      requireLatestQuote(record, quoteVersion);
      requireCurrent(record, version);
      const asOf = now();
      const entry = nextReappraisal(record, { reason, desiredPriceVnd, at: new Date(asOf).toISOString() });
      const updated = await apply(actor, record, REQUEST_REAPPRAISAL, {
        set: {
          status, draft: draftFromQuote(latestQuote(record)), reappraisals: [...reappraisalsOf(record), entry],
          input: { ...record.input, desiredPriceVnd: entry.desiredPriceVnd }, firstInput: record.firstInput ?? record.input,
          reviewDueAt: await findReviewDueAt(asOf, businessHours),
        },
        asOf, reason: entry.reason, detail: { quoteVersion, number: entry.number },
      });
      if (!updated) requireLatestQuote(await readOwned(actor, id), quoteVersion);
      return saved(updated);
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-024
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-025
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-049
     */
    async reschedule(actor, id, { version, visitAt }) {
      const record = await readOwned(actor, id);
      const status = nextStatus(RESCHEDULE, record.status);
      requireCurrent(record, version);
      const asOf = now();
      if (record.status !== SellRequestStatus.VISIT_MISSED) requireBeforeVisit(record.visit, asOf);
      const visit = { scheduledAt: await resolveTime(visitAt, asOf) };
      return saved(await apply(actor, record, RESCHEDULE, {
        set: { status, visit }, asOf, detail: { previousVisitAt: record.visit.scheduledAt, visitAt: visit.scheduledAt },
      }));
    },

    /**
     * The answer always names the offer the customer was looking at.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-057
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-058
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-059
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-060
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-193
     */
    async decide(actor, id, { version, offerVersion, choice, reason }) {
      const record = await readOwned(actor, id);
      const action = actionOfChoice(choice);
      const status = nextStatus(action, record.status);
      requireLatestOffer(record, offerVersion);
      requireCurrent(record, version);
      const asOf = now();
      const note = normalizeNote(reason);
      const decision = buildDecision(record, { choice, now: asOf });
      const updated = await apply(actor, record, action, {
        set: { status, decision, ...(action === DECLINE_OFFER ? { closedReason: note } : {}) },
        asOf, reason: note, detail: { offerVersion },
      });
      if (!updated) requireLatestOffer(await readOwned(actor, id), offerVersion);
      const view = saved(updated);
      if (action === DECLINE_OFFER) notify({ event: 'RETURNED', request: updated });
      return view;
    },

    /**
     * Only photos that belong to the offer the customer can see.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-056
     */
    async readInspectionPhoto(actor, id, photoId, size) {
      const record = await readOwned(actor, id);
      const photo = record.inspection?.photos.find(item => item.id === photoId);
      if (!photo || !latestOffer(record)?.photoIds.includes(photoId)) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
      return inspectionMedia.read(photo, size);
    },

    /**
     * Only the slip behind the answer that counts now.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-189
     */
    async readDecisionSlip(actor, id, slipId, size) {
      const record = await readOwned(actor, id);
      const slip = currentSlips(record).find(item => item.id === slipId);
      if (!slip || !record.decision?.slipIds?.includes(slipId)) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
      return inspectionMedia.read(slip, size);
    },

    /**
     * Only photos of the approved handover record.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-119
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-120
     */
    async readHandoverPhoto(actor, id, photoId, size) {
      const photo = approvedHandover(await readOwned(actor, id))?.photos.find(item => item.id === photoId);
      if (!photo) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
      return handoverMedia.read(photo, size);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-026 */
    async withdraw(actor, id, { version, reason }) {
      const record = await readOwned(actor, id);
      const status = nextStatus(WITHDRAW, record.status);
      requireCurrent(record, version);
      const closedReason = normalizeNote(reason);
      return saved(await apply(actor, record, WITHDRAW, {
        set: { status, closedReason }, asOf: now(), reason: closedReason,
      }));
    },
  };
}

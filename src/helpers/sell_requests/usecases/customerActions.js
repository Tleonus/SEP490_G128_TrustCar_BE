/**
 * @file helpers/sell_requests/usecases/customerActions.js
 * @description What a customer does with their own sell requests: read, accept a quote and book
 * the visit, move the visit, stop.
 */

import { nextStatus, SellRequestAction, sellRequestError } from '../domain/status.js';
import { latestQuote, normalizeNote } from '../domain/quote.js';
import { requireBeforeVisit, resolveVisitTime } from '../domain/visitTime.js';
import { customerDetail, customerSummary } from '../views.js';

const { ACCEPT, RESCHEDULE, WITHDRAW } = SellRequestAction;

/** @param {{ sellRequests: object, businessHours: () => Promise<object>, now?: () => number }} ports */
export function createCustomerSellRequestActions({ sellRequests, businessHours, now = Date.now }) {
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
    return customerDetail(record);
  }

  return {
    async list(actor, paging) {
      const { items, total } = await sellRequests.listByOwner(actor.customerId, paging);
      return { items: items.map(customerSummary), total };
    },

    async get(actor, id) {
      return customerDetail(await readOwned(actor, id));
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
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-024
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-025
     */
    async reschedule(actor, id, { version, visitAt }) {
      const record = await readOwned(actor, id);
      nextStatus(RESCHEDULE, record.status);
      requireCurrent(record, version);
      const asOf = now();
      requireBeforeVisit(record.visit, asOf);
      const visit = { scheduledAt: await resolveTime(visitAt, asOf) };
      return saved(await apply(actor, record, RESCHEDULE, {
        set: { visit }, asOf, detail: { previousVisitAt: record.visit.scheduledAt, visitAt: visit.scheduledAt },
      }));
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

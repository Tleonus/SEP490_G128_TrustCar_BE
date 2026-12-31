/**
 * @file helpers/sell_requests/usecases/staffActions.js
 * @description What showroom staff do with sell requests: list, claim, review, quote, reject and
 * hand over. The route decides who may enter; this file decides who may act on which request.
 */

import { Roles } from '../../../constants/appConstants.js';
import { SellRequestAction, sellRequestError } from '../domain/status.js';
import { buildChecklist, normalizeChecklist } from '../domain/checklist.js';
import { nextQuoteVersion, normalizeNote, normalizePrice } from '../domain/quote.js';
import { scoreSummary } from '../domain/score.js';
import { DELIVERY_STATUSES } from '../domain/handover.js';
import { visitDayRange } from '../domain/visitTime.js';
import { photoItemsOf } from '../assessmentView.js';
import { deliverySummary } from '../handoverViews.js';
import { staffSummary } from '../views.js';
import { createContractActions } from './contractActions.js';
import { createDecisionActions } from './decisionActions.js';
import { createHandoverActions } from './handoverActions.js';
import { createInspectionActions } from './inspectionActions.js';
import { createPurchaseActions } from './purchaseActions.js';
import { canHandle, createStaffTools, isDeliveryOnly, isManager, person } from './staffShared.js';

const { CLAIM, SAVE_REVIEW, QUOTE, REJECT, REASSIGN } = SellRequestAction;

/**
 * @param {{ sellRequests: object, staff: { findById: Function }, customers: { namesOf: Function },
 *   media: { read: Function }, inspectionMedia: { put: Function, read: Function, remove: Function },
 *   inspectionTemplates: { findCurrent: Function }, showroom: () => Promise<object>, businessHours: () => Promise<object>,
 *   contractMedia: { put: Function, read: Function, remove: Function }, handoverMedia: { put: Function, read: Function, remove: Function },
 *   handoverPageMedia: { put: Function, read: Function, remove: Function }, notify?: Function, now?: () => number }} ports
 */
export function createStaffSellRequestActions({
  sellRequests, staff, customers, media, inspectionMedia, inspectionTemplates, showroom, businessHours, contractMedia,
  handoverMedia, handoverPageMedia, notify = () => {}, now = Date.now,
}) {
  const tools = createStaffTools({ sellRequests, customers, now });
  const { read, readFor, namesOf, present, open, apply, timestamp } = tools;

  return {
    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-008
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-045
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-072
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-114
     */
    async list(actor, { status, mine, contractMine, handoverMine, visitDate, page, limit }) {
      const limited = isDeliveryOnly(actor);
      const { items, total } = await sellRequests.listForStaff({
        status, assigneeId: mine ? actor.id : null, contractHandlerId: contractMine ? actor.id : null,
        handoverHandlerId: handoverMine ? actor.id : null, deliveryStatuses: limited ? DELIVERY_STATUSES : null,
        visitDay: visitDate ? visitDayRange(visitDate) : null,
      }, { page, limit });
      if (limited) return { items: items.map(deliverySummary), total };
      const names = await namesOf(items);
      return { items: items.map(record => staffSummary(record, names.get(record.ownerId) ?? null, now())), total };
    },

    async get(actor, id) {
      return present(await readFor(actor, id), actor);
    },

    async readEvidence(_actor, id, evidenceId, size) {
      const { assessmentSnapshot } = await read(id);
      const item = assessmentSnapshot.evidence?.find(asset => asset.id === evidenceId);
      if (!item) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
      return media.read(item, size);
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-009
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-010
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-139
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-176
     */
    async claim(actor, id, { version }) {
      if (!canHandle(actor.roles)) throw sellRequestError('FORBIDDEN');
      const { record, status } = await open(actor, id, CLAIM, version);
      const draft = {
        checklist: buildChecklist(record.assessmentSnapshot, photoItemsOf(record.assessmentSnapshot)), note: null, priceVnd: null,
      };
      const updated = await apply(actor, record, CLAIM, { set: { status, assignee: person(actor), draft }, at: timestamp() });
      notify({ event: 'CLAIMED', request: updated });
      return present(updated);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-011 */
    async saveReview(actor, id, { version, checklist, note, priceVnd }) {
      const { record } = await open(actor, id, SAVE_REVIEW, version);
      const photoItems = photoItemsOf(record.assessmentSnapshot);
      const draft = { checklist: normalizeChecklist(checklist, { photoItems }), note: normalizeNote(note), priceVnd: normalizePrice(priceVnd) };
      return present(await apply(actor, record, SAVE_REVIEW, { set: { draft }, at: timestamp() }));
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-013
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-014
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-015
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-158
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-163
     */
    async quote(actor, id, { version, checklist, note, priceVnd }) {
      const { record, status } = await open(actor, id, QUOTE, version);
      const at = timestamp();
      const items = normalizeChecklist(checklist, { complete: true, photoItems: photoItemsOf(record.assessmentSnapshot) });
      const quote = {
        version: nextQuoteVersion(record), checklist: items, ...scoreSummary(items),
        priceVnd: normalizePrice(priceVnd, { complete: true }),
        note: normalizeNote(note), quotedBy: person(actor), quotedAt: at,
      };
      const updated = await apply(actor, record, QUOTE, {
        set: { status, draft: null }, quote, detail: { quoteVersion: quote.version }, at,
      });
      notify({ event: 'QUOTED', request: updated });
      return present(updated);
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-016
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-017
     */
    async reject(actor, id, { version, reason }) {
      const { record, status } = await open(actor, id, REJECT, version);
      const closedReason = normalizeNote(reason);
      if (!closedReason) throw sellRequestError('REASON_REQUIRED');
      const updated = await apply(actor, record, REJECT, {
        set: { status, closedReason }, reason: closedReason, at: timestamp(),
      });
      notify({ event: 'REJECTED', request: updated });
      return present(updated);
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-018
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-019
     */
    async reassign(actor, id, { version, assigneeId }) {
      if (!isManager(actor)) throw sellRequestError('FORBIDDEN');
      const { record } = await open(actor, id, REASSIGN, version);
      const target = await staff.findById(assigneeId);
      if (!target?.active || !canHandle(target.roles) || target.id === record.assignee?.id) {
        throw sellRequestError('VALIDATION_ERROR');
      }
      return present(await apply(actor, record, REASSIGN, {
        set: { assignee: person(target) }, at: timestamp(),
        detail: { previousAssignee: record.assignee?.name ?? null, assignee: target.name ?? null },
      }), actor);
    },

    ...createInspectionActions({ tools, media: inspectionMedia, templates: inspectionTemplates, businessHours, notify, now }),
    ...createDecisionActions({ sellRequests, tools, media: inspectionMedia, notify, now }),
    ...createPurchaseActions({ tools, notify }),
    ...createContractActions({ tools, staff, showroom, media: contractMedia, notify, now }),
    ...createHandoverActions({ tools, staff, media: handoverMedia, pageMedia: handoverPageMedia, notify, now }),
  };
}

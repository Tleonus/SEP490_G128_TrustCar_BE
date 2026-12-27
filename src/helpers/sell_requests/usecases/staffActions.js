/**
 * @file helpers/sell_requests/usecases/staffActions.js
 * @description What showroom staff do with sell requests: list, claim, review, quote, reject and
 * hand over. The route decides who may enter; this file decides who may act on which request.
 */

import { Roles } from '../../../constants/appConstants.js';
import { nextStatus, SellRequestAction, sellRequestError } from '../domain/status.js';
import { buildChecklist, normalizeChecklist } from '../domain/checklist.js';
import { nextQuoteVersion, normalizeNote, normalizeRange } from '../domain/quote.js';
import { staffDetail, staffSummary } from '../views.js';

const { CLAIM, SAVE_REVIEW, QUOTE, REJECT, REASSIGN } = SellRequestAction;

export const SELL_REQUEST_HANDLER_ROLES = Object.freeze([Roles.INSPECTOR_STAFF, Roles.MANAGER]);

const isManager = actor => actor.roles.includes(Roles.MANAGER);
const canHandle = roles => SELL_REQUEST_HANDLER_ROLES.some(role => roles.includes(role));
const person = ({ id, name }) => ({ id, name: name ?? null });

/**
 * @param {{ sellRequests: object, staff: { findById: Function }, customers: { namesOf: Function },
 *   media: { read: Function }, notify?: Function, now?: () => number }} ports
 */
export function createStaffSellRequestActions({
  sellRequests, staff, customers, media, notify = () => {}, now = Date.now,
}) {
  async function read(id) {
    const record = await sellRequests.findById(id);
    if (!record) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
    return record;
  }

  const namesOf = records => customers.namesOf([...new Set(records.map(record => record.ownerId))]).catch(() => new Map());

  async function present(record) {
    return staffDetail(record, (await namesOf([record])).get(record.ownerId) ?? null);
  }

  /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-029 */
  function requireHandler(actor, record) {
    if (!canHandle(actor.roles) || (record.assignee && !isManager(actor) && record.assignee.id !== actor.id)) {
      throw sellRequestError('FORBIDDEN');
    }
  }

  /** Permission, state and version are checked in one place, before any input is stored. */
  async function open(actor, id, action, version) {
    const record = await read(id);
    if (action !== CLAIM) requireHandler(actor, record);
    const status = nextStatus(action, record.status);
    if (record.version !== version) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
    return { record, status };
  }

  async function apply(actor, record, action, { set = {}, quote, reason = null, detail = null, at }) {
    const updated = await sellRequests.updateIfCurrent(record, { set, quote, history: {
      at, action, actorId: actor.id, actorName: actor.name ?? null,
      actorRole: isManager(actor) ? Roles.MANAGER : Roles.INSPECTOR_STAFF,
      from: record.status, to: set.status ?? record.status, reason, detail,
    } });
    if (!updated) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
    return updated;
  }

  const timestamp = () => new Date(now()).toISOString();

  return {
    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-008 */
    async list(actor, { status, mine, page, limit }) {
      const { items, total } = await sellRequests.listForStaff({ status, assigneeId: mine ? actor.id : null }, { page, limit });
      const names = await namesOf(items);
      return { items: items.map(record => staffSummary(record, names.get(record.ownerId) ?? null)), total };
    },

    async get(_actor, id) {
      return present(await read(id));
    },

    async readEvidence(_actor, id, evidenceId) {
      const { assessmentSnapshot } = await read(id);
      const item = assessmentSnapshot.evidence?.find(asset => asset.id === evidenceId);
      if (!item) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
      return media.read(item);
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-009
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-010
     */
    async claim(actor, id, { version }) {
      if (!canHandle(actor.roles)) throw sellRequestError('FORBIDDEN');
      const { record, status } = await open(actor, id, CLAIM, version);
      const suggested = record.valuationSnapshot?.range;
      const range = normalizeRange(suggested?.minVnd > 0 ? suggested : null);
      const draft = { checklist: buildChecklist(record.assessmentSnapshot), note: null, range };
      return present(await apply(actor, record, CLAIM, {
        set: { status, assignee: person(actor), draft }, at: timestamp(),
      }));
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-011 */
    async saveReview(actor, id, { version, checklist, note, range }) {
      const { record } = await open(actor, id, SAVE_REVIEW, version);
      const draft = { checklist: normalizeChecklist(checklist), note: normalizeNote(note), range: normalizeRange(range) };
      return present(await apply(actor, record, SAVE_REVIEW, { set: { draft }, at: timestamp() }));
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-013
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-014
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-015
     */
    async quote(actor, id, { version, checklist, note, range }) {
      const { record, status } = await open(actor, id, QUOTE, version);
      const at = timestamp();
      const quote = {
        version: nextQuoteVersion(record),
        checklist: normalizeChecklist(checklist, { complete: true }),
        range: normalizeRange(range, { complete: true }),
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
      }));
    },
  };
}

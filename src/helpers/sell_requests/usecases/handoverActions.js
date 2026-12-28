/**
 * @file helpers/sell_requests/usecases/handoverActions.js
 * @description The showroom takes a consigned car: one delivery person claims the job and writes
 * the record, a Manager compares it with the contract and approves it or sends it back. Nothing
 * here creates or changes a car in stock.
 */

import { ContractVersionStatus } from '../domain/contract.js';
import {
  buildHandoverVersion, decideHandover, emptyHandover, latestHandover, normalizeHandover, requireMatchingHandover,
  requireOtherHandoverApprover, sameContent,
} from '../domain/handover.js';
import { SellRequestAction, sellRequestError } from '../domain/status.js';
import { createHandoverFiles } from './handoverFiles.js';
import { canReceive, person, requireManager, requireReason } from './staffShared.js';

const { CLAIM_HANDOVER, REASSIGN_HANDOVER, SAVE_HANDOVER, SUBMIT_HANDOVER, APPROVE_HANDOVER, REJECT_HANDOVER } = SellRequestAction;

/**
 * @param {{ tools: object, staff: { findById: Function }, media: { put: Function, read: Function, remove: Function },
 *   pageMedia: { put: Function, read: Function, remove: Function }, notify: Function, now: () => number }} ports
 */
export function createHandoverActions({ tools, staff, media, pageMedia, notify, now }) {
  const { present, openHandover, applyHandover, timestamp } = tools;
  const files = createHandoverFiles({ tools, media, pageMedia, now });

  /** A decision on the version waiting for the Manager. */
  function decide(actor, { record, status }, action, { versionStatus, reason = null }) {
    const at = timestamp();
    const handover = decideHandover(record.handover, { status: versionStatus, decidedBy: person(actor), decidedAt: at, reason });
    return applyHandover(actor, record, action, {
      set: { status, handover }, reason, detail: { handoverVersion: latestHandover(record).version }, at,
    });
  }

  return {
    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-099
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-100
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-102
     */
    async claimHandover(actor, id, { version }) {
      const { record } = await openHandover(actor, id, CLAIM_HANDOVER, version);
      if (record.handover) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
      return present(await applyHandover(actor, record, CLAIM_HANDOVER, {
        set: { handover: emptyHandover(person(actor)) }, at: timestamp(),
      }), actor);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-107 */
    async reassignHandover(actor, id, { version, assigneeId }) {
      requireManager(actor);
      const { record } = await openHandover(actor, id, REASSIGN_HANDOVER, version);
      const target = await staff.findById(assigneeId);
      const previous = record.handover?.handler ?? null;
      if (!target?.active || !canReceive(target.roles) || target.id === previous?.id) {
        throw sellRequestError('VALIDATION_ERROR', ['assigneeId']);
      }
      const handler = person(target);
      const handover = record.handover ? { ...record.handover, handler } : emptyHandover(handler);
      return present(await applyHandover(actor, record, REASSIGN_HANDOVER, {
        set: { handover }, detail: { previousAssignee: previous?.name ?? null, assignee: handler.name }, at: timestamp(),
      }), actor);
    },

    /**
     * Pages signed on the old words no longer count.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-101
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-104
     */
    async saveHandover(actor, id, { version, content }) {
      const { record } = await openHandover(actor, id, SAVE_HANDOVER, version);
      const draft = normalizeHandover(record, content, { now: now() });
      const dropped = sameContent(draft, record.handover.draft) ? [] : record.handover.pages;
      const handover = { ...record.handover, draft, pages: dropped.length > 0 ? [] : record.handover.pages };
      const updated = await applyHandover(actor, record, SAVE_HANDOVER, { set: { handover }, at: timestamp() });
      await files.discardPages(dropped);
      return present(updated, actor);
    },

    /**
     * Only what was saved and printed can be sent. The scans move into the version, so a record
     * that comes back has to be signed again under its new number.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-105
     */
    async submitHandover(actor, id, { version }) {
      const { record, status } = await openHandover(actor, id, SUBMIT_HANDOVER, version);
      const at = timestamp();
      const sent = buildHandoverVersion(record, { submittedBy: person(actor), submittedAt: at, now: now() });
      const handover = { ...record.handover, pages: [], versions: [...record.handover.versions, sent] };
      return present(await applyHandover(actor, record, SUBMIT_HANDOVER, {
        set: { status, handover }, detail: { handoverVersion: sent.version }, at,
      }), actor);
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-109
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-110
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-113
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-119
     */
    async approveHandover(actor, id, { version }) {
      requireManager(actor);
      const opened = await openHandover(actor, id, APPROVE_HANDOVER, version);
      requireOtherHandoverApprover(opened.record, actor.id);
      requireMatchingHandover(opened.record);
      const updated = await decide(actor, opened, APPROVE_HANDOVER, { versionStatus: ContractVersionStatus.APPROVED });
      notify({ event: 'HANDOVER_APPROVED', request: updated });
      return present(updated, actor);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-112 */
    async rejectHandover(actor, id, { version, reason }) {
      requireManager(actor);
      const opened = await openHandover(actor, id, REJECT_HANDOVER, version);
      return present(await decide(actor, opened, REJECT_HANDOVER, {
        versionStatus: ContractVersionStatus.REJECTED, reason: requireReason(reason),
      }), actor);
    },

    ...files.actions,
  };
}

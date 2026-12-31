/**
 * @file helpers/sell_requests/usecases/decisionActions.js
 * @description The customer answers at the showroom: they sign a paper slip, staff photograph it
 * and record the choice. A Manager can take back an answer that was recorded by mistake.
 */

import { randomUUID } from 'node:crypto';
import {
  actionOfChoice, buildDecision, cancelSlips, currentSlips, DecisionChannel, requireCancellable, requireSlipRoom,
} from '../domain/decision.js';
import { latestOffer, requireLatestOffer } from '../domain/offer.js';
import { normalizeNote } from '../domain/quote.js';
import { SellRequestAction, SellRequestStatus, sellRequestError } from '../domain/status.js';
import { person, requireManager, requireReason } from './staffShared.js';

const { CHANGE_SLIPS, CANCEL_DECISION, DECLINE_OFFER } = SellRequestAction;

/**
 * @param {{ sellRequests: { findOpenByAssessments: Function }, tools: object,
 *   media: { put: Function, read: Function, remove: Function }, notify: Function, now: () => number, makeId?: () => string }} ports
 */
export function createDecisionActions({ sellRequests, tools, media, notify, now, makeId = randomUUID }) {
  const { read, present, open, write, apply, timestamp } = tools;

  const discard = slip => media.remove(slip)
    .catch(() => console.error(`Decision slip ${slip.id} was not deleted from storage.`));

  /** The same car may have been sent in again after this request was closed. */
  async function requireNoOtherOpenRequest({ ownerId, input, firstInput }) {
    const assessmentIds = [...new Set([input.assessmentId, firstInput?.assessmentId].filter(Boolean))];
    const others = await sellRequests.findOpenByAssessments(ownerId, assessmentIds);
    if (others.length > 0) throw sellRequestError('SELL_REQUEST_ALREADY_OPEN');
  }

  return {
    /**
     * The file is stored first and removed again when the request changed in the meantime.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-185
     */
    async addDecisionSlip(actor, id, { version, bytes }) {
      const { record } = await open(actor, id, CHANGE_SLIPS, version);
      requireSlipRoom(record);
      const slipId = makeId();
      const slip = { id: slipId, offerVersion: latestOffer(record).version, ...await media.put(slipId, bytes) };
      const decisionSlips = [...(record.decisionSlips ?? []), slip];
      try {
        return await present(await write(record, { set: { decisionSlips }, history: null, at: timestamp() }));
      } catch (error) {
        if (error?.code === 'SELL_REQUEST_STATE_CONFLICT') await discard(slip);
        throw error;
      }
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-185 */
    async removeDecisionSlip(actor, id, slipId, { version }) {
      const { record } = await open(actor, id, CHANGE_SLIPS, version);
      const slip = currentSlips(record).find(item => item.id === slipId);
      if (!slip) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
      const decisionSlips = record.decisionSlips.filter(item => item !== slip);
      const updated = await write(record, { set: { decisionSlips }, history: null, at: timestamp() });
      await discard(slip);
      return present(updated);
    },

    /** Only the person who handles the request and Managers: the slip shows a signature. */
    async readDecisionSlip(actor, id, slipId, size) {
      const record = await read(id);
      tools.requireHandler(actor, record);
      const slip = record.decisionSlips?.find(item => item.id === slipId);
      if (!slip) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
      return media.read(slip, size);
    },

    /**
     * One guarded write, so an answer given on the website at the same moment wins or loses as a whole.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-186
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-187
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-188
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-189
     */
    async recordDecision(actor, id, { version, offerVersion, choice, reason }) {
      const action = actionOfChoice(choice);
      const { record, status } = await open(actor, id, action, version);
      requireLatestOffer(record, offerVersion);
      const note = normalizeNote(reason);
      const decision = buildDecision(record, { choice, now: now(), recordedBy: person(actor) });
      const updated = await apply(actor, record, action, {
        set: { status, decision, ...(action === DECLINE_OFFER ? { closedReason: note } : {}) }, reason: note,
        detail: { offerVersion, channel: DecisionChannel.SHOWROOM, slipIds: decision.slipIds }, at: decision.at,
      });
      notify({ event: 'DECISION_RECORDED', request: updated });
      return present(updated);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-191 */
    async cancelDecision(actor, id, { version, reason }) {
      requireManager(actor);
      const { record, status } = await open(actor, id, CANCEL_DECISION, version);
      requireCancellable(record);
      const note = requireReason(reason);
      if (record.status === SellRequestStatus.RETURNED) await requireNoOtherOpenRequest(record);
      const at = timestamp();
      const { choice, offerVersion, slipIds, recordedBy } = record.decision;
      const updated = await apply(actor, record, CANCEL_DECISION, {
        set: { status, decision: null, purchase: null, closedReason: null, decisionSlips: cancelSlips(record, at) },
        reason: note, detail: { choice, offerVersion, slipIds, recordedBy: recordedBy.name }, at,
      });
      notify({ event: 'DECISION_CANCELLED', request: updated });
      return present(updated);
    },
  };
}

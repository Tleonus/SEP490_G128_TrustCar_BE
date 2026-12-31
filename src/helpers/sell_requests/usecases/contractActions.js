/**
 * @file helpers/sell_requests/usecases/contractActions.js
 * @description Preparing a consignment contract: one salesperson claims it and writes the terms,
 * another Manager approves them or sends them back, and only an approved version can be printed.
 * Nothing here creates or changes a car in stock.
 */

import { SellRequestAction, SellRequestStatus, sellRequestError } from '../domain/status.js';
import {
  buildContractVersion, ContractVersionStatus, decideContract, initialTerms, latestContract, normalizeTerms,
  requireOtherContractApprover,
} from '../domain/contract.js';
import { printableContract } from '../contractViews.js';
import { createContractSigning } from './contractSigning.js';
import { canContract, person, requireManager, requireReason } from './staffShared.js';

const {
  CLAIM_CONTRACT, REASSIGN_CONTRACT, SAVE_CONTRACT, SUBMIT_CONTRACT, APPROVE_CONTRACT, REJECT_CONTRACT, REOPEN_CONTRACT,
  STOP_CONTRACT,
} = SellRequestAction;

/**
 * @param {{ tools: object, staff: { findById: Function }, showroom: () => Promise<{ name: string, address: string, phone: string }>,
 *   media: { put: Function, read: Function, remove: Function }, notify: Function, now: () => number }} ports
 */
export function createContractActions({ tools, staff, showroom, media, notify, now }) {
  const { read, nameOf, seesContract, present, openContract, applyContract, timestamp } = tools;
  const signing = createContractSigning({ tools, media, notify, now });

  const emptyContract = async (record, handler) => ({
    handler, draft: initialTerms(record, await nameOf(record)), versions: [], pages: [], signature: null,
  });

  /** A decision on the version waiting for the Manager. */
  function decide(actor, { record, status }, action, { versionStatus, reason = null }) {
    const at = timestamp();
    const contract = decideContract(record.contract, { status: versionStatus, decidedBy: person(actor), decidedAt: at, reason });
    return applyContract(actor, record, action, {
      set: { status, contract }, reason, detail: { contractVersion: latestContract(record).version }, at,
    });
  }

  return {
    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-072
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-073
     */
    async claimContract(actor, id, { version }) {
      const { record } = await openContract(actor, id, CLAIM_CONTRACT, version);
      if (record.contract) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
      return present(await applyContract(actor, record, CLAIM_CONTRACT, {
        set: { contract: await emptyContract(record, person(actor)) }, at: timestamp(),
      }), actor);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-077 */
    async reassignContract(actor, id, { version, assigneeId }) {
      requireManager(actor);
      const { record } = await openContract(actor, id, REASSIGN_CONTRACT, version);
      const target = await staff.findById(assigneeId);
      const previous = record.contract?.handler ?? null;
      if (!target?.active || !canContract(target.roles) || target.id === previous?.id) {
        throw sellRequestError('VALIDATION_ERROR', ['assigneeId']);
      }
      const handler = person(target);
      const contract = record.contract ? { ...record.contract, handler } : await emptyContract(record, handler);
      return present(await applyContract(actor, record, REASSIGN_CONTRACT, {
        set: { contract }, detail: { previousAssignee: previous?.name ?? null, assignee: handler.name }, at: timestamp(),
      }), actor);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-074 */
    async saveContract(actor, id, { version, terms }) {
      const { record } = await openContract(actor, id, SAVE_CONTRACT, version);
      const contract = { ...record.contract, draft: normalizeTerms(terms) };
      return present(await applyContract(actor, record, SAVE_CONTRACT, { set: { contract }, at: timestamp() }), actor);
    },

    /**
     * The showroom's details are copied, so a later change of settings never alters a sent version.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-075
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-076
     */
    async submitContract(actor, id, { version, terms }) {
      const { record, status } = await openContract(actor, id, SUBMIT_CONTRACT, version);
      const draft = normalizeTerms(terms, { complete: true, now: now() });
      const at = timestamp();
      const sent = buildContractVersion(record, draft, { showroom: await showroom(), submittedBy: person(actor), submittedAt: at });
      const contract = { ...record.contract, draft, versions: [...record.contract.versions, sent] };
      return present(await applyContract(actor, record, SUBMIT_CONTRACT, {
        set: { status, contract }, detail: { contractVersion: sent.version }, at,
      }), actor);
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-078
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-080
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-097
     */
    async approveContract(actor, id, { version }) {
      requireManager(actor);
      const opened = await openContract(actor, id, APPROVE_CONTRACT, version);
      requireOtherContractApprover(opened.record, actor.id);
      const updated = await decide(actor, opened, APPROVE_CONTRACT, { versionStatus: ContractVersionStatus.APPROVED });
      notify({ event: 'CONTRACT_APPROVED', request: updated });
      return present(updated, actor);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-079 */
    async rejectContract(actor, id, { version, reason }) {
      requireManager(actor);
      const opened = await openContract(actor, id, REJECT_CONTRACT, version);
      return present(await decide(actor, opened, REJECT_CONTRACT, {
        versionStatus: ContractVersionStatus.REJECTED, reason: requireReason(reason),
      }), actor);
    },

    /**
     * Pages already scanned belong to the version that no longer applies.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-081
     */
    async reopenContract(actor, id, { version, reason }) {
      const { record, status } = await openContract(actor, id, REOPEN_CONTRACT, version);
      const note = requireReason(reason);
      const contract = { ...decideContract(record.contract, { status: ContractVersionStatus.REOPENED, reason: note }), pages: [] };
      const updated = await applyContract(actor, record, REOPEN_CONTRACT, {
        set: { status, contract }, reason: note, detail: { contractVersion: latestContract(record).version }, at: timestamp(),
      });
      await signing.discardPages(record.contract.pages);
      return present(updated, actor);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-082 */
    async printContract(actor, id) {
      const record = await read(id);
      if (!seesContract(actor, record)) throw sellRequestError('FORBIDDEN');
      const contract = printableContract(record);
      if (!contract) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
      return contract;
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-093
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-094
     */
    async stopContract(actor, id, { version, reason }) {
      const { record, status } = await openContract(actor, id, STOP_CONTRACT, version);
      if (record.status === SellRequestStatus.CONTRACT_SIGNED) requireManager(actor);
      const closedReason = requireReason(reason);
      const updated = await applyContract(actor, record, STOP_CONTRACT, {
        set: { status, closedReason }, reason: closedReason, at: timestamp(),
      });
      notify({ event: 'RETURNED', request: updated });
      return present(updated, actor);
    },

    ...signing.actions,
  };
}

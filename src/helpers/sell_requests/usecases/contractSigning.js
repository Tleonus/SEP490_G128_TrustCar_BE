/**
 * @file helpers/sell_requests/usecases/contractSigning.js
 * @description After approval: scans of the signed paper, the signing itself, and the money the
 * customer paid outside the system. This records a payment; it never moves or refunds money.
 */

import { randomUUID } from 'node:crypto';
import { SellRequestAction, sellRequestError } from '../domain/status.js';
import { buildSignature, requirePageRoom } from '../domain/contract.js';
import { buildPayment, statusAfterPayment, voidPayment } from '../domain/payment.js';
import { person, requireManager, requireReason } from './staffShared.js';

const { CHANGE_PAGES, SIGN_CONTRACT, RECORD_PAYMENT, VOID_PAYMENT } = SellRequestAction;

/**
 * @param {{ tools: object, media: { put: Function, read: Function, remove: Function }, notify: Function,
 *   now: () => number, makeId?: () => string }} ports
 */
export function createContractSigning({ tools, media, notify, now, makeId = randomUUID }) {
  const { read, seesContract, present, openContract, write, applyContract, timestamp } = tools;

  const discard = page => media.remove(page)
    .catch(() => console.error(`Contract page ${page.id} was not deleted from storage.`));

  const actions = {
    /**
     * The file is stored first and removed again when the request changed in the meantime.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-084
     */
    async addContractPage(actor, id, { version, bytes }) {
      const { record } = await openContract(actor, id, CHANGE_PAGES, version);
      requirePageRoom(record.contract);
      const pageId = makeId();
      const page = { id: pageId, ...await media.put(pageId, bytes) };
      const contract = { ...record.contract, pages: [...record.contract.pages, page] };
      try {
        return await present(await write(record, { set: { contract }, history: null, at: timestamp() }), actor);
      } catch (error) {
        if (error?.code === 'SELL_REQUEST_STATE_CONFLICT') await discard(page);
        throw error;
      }
    },

    async removeContractPage(actor, id, pageId, { version }) {
      const { record } = await openContract(actor, id, CHANGE_PAGES, version);
      const page = record.contract.pages.find(item => item.id === pageId);
      if (!page) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
      const contract = { ...record.contract, pages: record.contract.pages.filter(item => item !== page) };
      const updated = await write(record, { set: { contract }, history: null, at: timestamp() });
      await discard(page);
      return present(updated, actor);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-086 */
    async readContractPage(actor, id, pageId, size) {
      const record = await read(id);
      if (!seesContract(actor, record)) throw sellRequestError('FORBIDDEN');
      const page = record.contract?.pages.find(item => item.id === pageId);
      if (!page) throw sellRequestError('SELL_REQUEST_NOT_FOUND');
      return media.read(page, size);
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-084
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-085
     */
    async signContract(actor, id, { version, contractVersion, signedOn }) {
      const { record, status } = await openContract(actor, id, SIGN_CONTRACT, version);
      const at = timestamp();
      const signature = buildSignature(record, { contractVersion, signedOn }, { by: person(actor), at, now: now() });
      return present(await applyContract(actor, record, SIGN_CONTRACT, {
        set: { status, contract: { ...record.contract, signature } }, detail: { contractVersion, signedOn }, at,
      }), actor);
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-087
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-089
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-090
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-092
     */
    async recordPayment(actor, id, { version, ...input }) {
      const { record } = await openContract(actor, id, RECORD_PAYMENT, version);
      const at = timestamp();
      const payment = buildPayment(record, input, { id: makeId(), recordedBy: person(actor), recordedAt: at, now: now() });
      const updated = await applyContract(actor, record, RECORD_PAYMENT, {
        set: { status: statusAfterPayment(record), payments: [...(record.payments ?? []), payment] },
        detail: { paymentId: payment.id }, at,
      });
      notify({ event: 'PAYMENT_RECORDED', request: updated });
      return present(updated, actor);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-091 */
    async voidPayment(actor, id, { version, reason }) {
      requireManager(actor);
      const { record, status } = await openContract(actor, id, VOID_PAYMENT, version);
      const at = timestamp();
      const voidReason = requireReason(reason);
      const payments = voidPayment(record, { voidedBy: person(actor), voidedAt: at, voidReason });
      const updated = await applyContract(actor, record, VOID_PAYMENT, { set: { status, payments }, reason: voidReason, at });
      notify({ event: 'PAYMENT_VOIDED', request: updated });
      return present(updated, actor);
    },
  };

  return { actions, discardPages: pages => Promise.all(pages.map(discard)) };
}

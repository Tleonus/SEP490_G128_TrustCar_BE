/**
 * @file helpers/sell_requests/usecases/purchaseActions.js
 * @description The Manager's decision to buy: staff send the agreed offer, a Manager who did not
 * make that offer approves it, or sends it back with a reason. Approving creates no car in stock,
 * no payment and no contract (REQ-071).
 */

import { SellRequestAction, sellRequestError } from '../domain/status.js';
import { latestOffer, PurchaseStatus, requireOtherApprover } from '../domain/offer.js';
import { normalizeNote } from '../domain/quote.js';
import { isManager, person } from './staffShared.js';

const { SEND_PURCHASE, APPROVE_PURCHASE, REJECT_PURCHASE } = SellRequestAction;

/** @param {{ tools: object, notify: Function }} ports */
export function createPurchaseActions({ tools: { present, open, apply, timestamp }, notify }) {
  function requireManager(actor) {
    if (!isManager(actor)) throw sellRequestError('FORBIDDEN');
  }

  return {
    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-062 */
    async sendPurchase(actor, id, { version }) {
      const { record, status } = await open(actor, id, SEND_PURCHASE, version);
      const at = timestamp();
      const { version: offerVersion, priceVnd } = latestOffer(record);
      const purchase = {
        status: PurchaseStatus.PENDING, offerVersion, priceVnd, sentBy: person(actor), sentAt: at,
        decidedBy: null, decidedAt: null, reason: null,
      };
      return present(await apply(actor, record, SEND_PURCHASE, { set: { status, purchase }, detail: { offerVersion }, at }));
    },

    /**
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-064
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-066
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-071
     */
    async approvePurchase(actor, id, { version }) {
      requireManager(actor);
      const { record, status } = await open(actor, id, APPROVE_PURCHASE, version);
      requireOtherApprover(record, actor.id);
      const at = timestamp();
      const purchase = { ...record.purchase, status: PurchaseStatus.APPROVED, decidedBy: person(actor), decidedAt: at };
      const updated = await apply(actor, record, APPROVE_PURCHASE, {
        set: { status, purchase }, detail: { offerVersion: purchase.offerVersion }, at,
      });
      notify({ event: 'PURCHASE_APPROVED', request: updated });
      return present(updated);
    },

    /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-065 */
    async rejectPurchase(actor, id, { version, reason }) {
      requireManager(actor);
      const { record, status } = await open(actor, id, REJECT_PURCHASE, version);
      const note = normalizeNote(reason);
      if (!note) throw sellRequestError('REASON_REQUIRED');
      const at = timestamp();
      const purchase = { ...record.purchase, status: PurchaseStatus.REJECTED, decidedBy: person(actor), decidedAt: at, reason: note };
      return present(await apply(actor, record, REJECT_PURCHASE, {
        set: { status, purchase }, reason: note, detail: { offerVersion: purchase.offerVersion }, at,
      }));
    },
  };
}

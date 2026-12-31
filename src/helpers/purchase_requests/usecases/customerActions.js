/**
 * @file helpers/purchase_requests/usecases/customerActions.js
 * @description What a customer does with their own purchase requests.
 */

import { normalizeReason } from '../../appointments/appointmentInput.js';
import { cancelPurchase } from '../cancelPurchase.js';
import { DepositChoice, PurchaseAction, purchaseError } from '../domain/status.js';
import { noteOf } from '../input.js';
import { customerDetail, summary } from '../views.js';

/** @param {{ store: object, visits: object, submitPurchase: Function, tools: object, depositActions: object, now: () => number }} ports */
export function createCustomerPurchaseActions({ store, visits, submitPurchase, tools, depositActions, now }) {
  /** Somebody else's request gets the same answer as one that does not exist. */
  async function readOwned(actor, id) {
    const record = await store.findByOwner(id, actor.customerId);
    if (!record) throw purchaseError('PURCHASE_NOT_FOUND');
    return tools.refresh(record);
  }
  const view = async (actor, record) => customerDetail(record, await tools.partsOf(record, actor));

  return {
    async submit(actor, command) {
      const { record, created } = await submitPurchase({ actor, customerId: actor.customerId, byStaff: false }, command);
      return { created, request: await view(actor, record) };
    },

    async list(actor, paging) {
      const { items, total } = await store.listByOwner(actor.customerId, paging);
      return { items: (await Promise.all(items.map(tools.refresh))).map(summary), total };
    },

    get: async (actor, id) => view(actor, await readOwned(actor, id)),

    async startDeposit(actor, id, input) {
      const record = await readOwned(actor, id);
      return view(actor, await depositActions.startDeposit({ record, actor, customer: actor.user, input }));
    },

    /** @ears .sdd/features/car-purchase/SPEC.md#REQ-016 */
    async skipDeposit(actor, id, { version }) {
      const record = await readOwned(actor, id);
      tools.requireCurrent(record, version);
      const set = { depositChoice: DepositChoice.NO_DEPOSIT };
      return view(actor, await tools.apply(record, { action: PurchaseAction.SKIP_DEPOSIT, actor, set }));
    },

    /** @ears .sdd/features/car-purchase/SPEC.md#REQ-025 */
    async cancel(actor, id, { version, reason }) {
      const record = await readOwned(actor, id);
      tools.requireCurrent(record, version);
      const note = noteOf(reason, 'reason');
      const { record: updated, closedVisit } = await cancelPurchase({
        store, record, actor, reason: note, visitReason: normalizeReason(note), now: new Date(now()),
      });
      if (closedVisit) await visits.logCancelled(closedVisit, actor.id);
      return view(actor, updated);
    },
  };
}

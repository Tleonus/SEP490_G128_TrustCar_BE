/**
 * @file helpers/purchase_requests/usecases/depositActions.js
 * @description Accepting the deposit policy and opening the deposit, by the customer online or by
 * staff from the slip the customer signed at the showroom.
 */

import { DepositChoice, DepositState, nextStatus, PurchaseAction, purchaseError } from '../domain/status.js';
import { assertDepositTime } from '../domain/holdTime.js';

/** @param {{ deposits: { create: Function }, now: () => number }} ports */
export function createDepositActions({ tools, deposits, now }) {
  /** The text the customer read must be the one in force. */
  async function requirePolicy(record, policyVersion) {
    const policy = await tools.currentPolicy(record);
    if (policy?.version !== policyVersion) throw purchaseError('DEPOSIT_POLICY_CHANGED');
    return policy;
  }

  return {
    requirePolicy,

    /**
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-014
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-015
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-018
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-019
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-036
     * @ears .sdd/features/car-purchase/SPEC.md#REQ-038
     */
    async startDeposit({ record, actor, customer, input, slip = null }) {
      const { version, policyVersion, amountVnd, paymentProvider } = input;
      nextStatus(PurchaseAction.START_DEPOSIT, record);
      tools.requireCurrent(record, version);
      const asOf = new Date(now());
      const visitAt = new Date(record.scheduledAt);
      assertDepositTime(asOf, visitAt);
      const policy = await requirePolicy(record, policyVersion);
      let updated = null;
      await deposits.create({
        user: customer, actor: { _id: actor.id }, carId: record.carId, depositAmount: amountVnd, paymentProvider,
        purchase: {
          requestId: record.id, visitAt, expectedPrice: policy.content.listedPriceVnd,
          agreement: {
            version: policy.version, text: policy.text, acceptedAt: asOf, channel: slip ? 'SIGNED_SLIP' : 'ONLINE',
            slipId: slip?.id ?? null, recordedBy: slip ? actor.id : null,
          },
          link: async (session, deposit) => {
            updated = await tools.apply(record, {
              action: PurchaseAction.START_DEPOSIT, actor,
              set: { depositChoice: DepositChoice.DEPOSIT, depositId: String(deposit._id), depositState: DepositState.PENDING },
            }, session);
          },
        },
      });
      return updated;
    },
  };
}

/**
 * @file helpers/purchase_requests/domain/depositChange.js
 * @description What a change of the deposit means for its purchase request. The same answer comes
 * out whenever it is asked, so a step that was missed can simply be repeated.
 */

import { DepositPaymentStatus, DepositStatus } from '../../../constants/depositConstants.js';
import { DepositChoice, DepositState, isOpenStatus, PurchaseAction, PurchaseStatus } from './status.js';

const ENDED = [DepositStatus.EXPIRED, DepositStatus.CANCELLED];

/** Where the money stands, or null when an unpaid deposit ended. */
export function depositStateOf({ status, paymentStatus }) {
  if (status === DepositStatus.PENDING_PAYMENT) return DepositState.PENDING;
  if (!ENDED.includes(status)) return DepositState.PAID;
  if (paymentStatus === DepositPaymentStatus.REFUND_PENDING) return DepositState.REFUND_PENDING;
  return paymentStatus === DepositPaymentStatus.REFUNDED ? DepositState.REFUNDED : null;
}

/** Without a paid deposit the customer chooses again, unless the visit has already started. */
const afterUnpaid = (record, now) => (Date.parse(record.scheduledAt) > now.getTime()
  ? { status: PurchaseStatus.DEPOSIT_OFFERED, depositChoice: null }
  : { status: PurchaseStatus.VISIT_READY, depositChoice: DepositChoice.NO_DEPOSIT });

/**
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-017
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-020
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-024
 * @returns {{ action: string, set: object }|null} null when the request already says so.
 */
export function changeForDeposit(record, deposit, now) {
  if (!record || record.depositId !== String(deposit._id)) return null;
  const depositState = depositStateOf(deposit);
  if (depositState === (record.depositState ?? null)) return null;
  const pending = record.status === PurchaseStatus.DEPOSIT_PENDING;

  if (depositState === DepositState.PAID) {
    return {
      action: PurchaseAction.DEPOSIT_PAID,
      set: { depositState, refundBaseAt: record.scheduledAt, ...(pending ? { status: PurchaseStatus.VISIT_READY } : {}) },
    };
  }
  if (depositState === DepositState.REFUND_PENDING) {
    return {
      action: PurchaseAction.DEPOSIT_REVIEW,
      set: { depositState, reviewRequired: true, ...(pending ? afterUnpaid(record, now) : {}) },
    };
  }
  if (depositState === DepositState.REFUNDED) {
    return { action: PurchaseAction.DEPOSIT_REFUNDED, set: { depositState, reviewRequired: false } };
  }
  if (depositState === null && isOpenStatus(record.status)) {
    return { action: PurchaseAction.DEPOSIT_ENDED, set: { depositState, ...(pending ? afterUnpaid(record, now) : {}) } };
  }
  return null;
}

/**
 * @file helpers/sell_requests/domain/payment.js
 * @description Money the customer paid to the showroom outside the system. An entry is never
 * edited; a mistake is voided and stays in the list.
 */

import { approvedContract, ContractLocation, requirePastDay } from './contract.js';
import { approvedHandover } from './handover.js';
import { SellRequestStatus, sellRequestError } from './status.js';

export const PaymentMethod = Object.freeze({ CASH: 'CASH', TRANSFER: 'TRANSFER' });
const maxReferenceLength = 100;

export const activePayment = record => record.payments?.find(({ voidedAt }) => !voidedAt) ?? null;

function referenceOf(method, value) {
  if (method === PaymentMethod.CASH) return null;
  const reference = typeof value === 'string' ? value.trim() : '';
  if (!reference || reference.length > maxReferenceLength) throw sellRequestError('VALIDATION_ERROR', ['reference']);
  return reference;
}

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-087
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-088
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-151
 */
export function buildPayment(record, { amountVnd, method, receivedOn, reference }, { id, recordedBy, recordedAt, now }) {
  if (!Object.hasOwn(PaymentMethod, method ?? '')) throw sellRequestError('VALIDATION_ERROR', ['method']);
  if (amountVnd !== approvedContract(record).terms.payableVnd) throw sellRequestError('PAYMENT_AMOUNT_MISMATCH');
  const day = requirePastDay(receivedOn, { from: record.contract.signature.signedOn, now, field: 'receivedOn' });
  return {
    id, amountVnd, method, receivedOn: day, reference: referenceOf(method, reference),
    recordedBy, recordedAt, voidedBy: null, voidedAt: null, voidReason: null,
  };
}

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-089
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-090
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-117
 */
export const statusAfterPayment = record => (
  approvedContract(record).terms.location === ContractLocation.SHOWROOM && !approvedHandover(record)
    ? SellRequestStatus.AWAITING_HANDOVER : SellRequestStatus.CONSIGNMENT_ACTIVE
);

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-091 */
export function voidPayment(record, { voidedBy, voidedAt, voidReason }) {
  const current = activePayment(record);
  if (!current) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
  return record.payments.map(item => (item === current ? { ...item, voidedBy, voidedAt, voidReason } : item));
}

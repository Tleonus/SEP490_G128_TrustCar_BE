/**
 * @file helpers/purchase_requests/views.js
 * @description What each side may see. Views list every returned property, so a new stored field
 * stays private until it is added here.
 */

import { formatVnIso } from '../appointments/appointmentSlotRules.js';
import { refundDeadline } from './domain/holdTime.js';
import { isIntact, viewOfPolicy } from './domain/policy.js';
import { DepositState } from './domain/status.js';

const visitOf = ({ appointmentId, scheduledAt }) => ({ appointmentId, scheduledAt: formatVnIso(new Date(scheduledAt)) });
const personOf = person => (person ? { id: person.id, name: person.name } : null);

export const summary = record => ({
  id: record.id, code: record.code, version: record.version, status: record.status, car: record.car, visit: visitOf(record),
  paymentPlan: record.paymentPlan, depositChoice: record.depositChoice ?? null, depositState: record.depositState ?? null,
  handler: personOf(record.handler), createdAt: record.createdAt, updatedAt: record.updatedAt,
});

/** The customer sees who works on the request, but not which staff member did each step. */
const customerHistory = history => history.map(({ action, at, actorRole, from, to, reason, detail }) => ({
  action, at, by: actorRole === 'CUSTOMER' ? 'CUSTOMER' : 'SHOWROOM', from, to,
  reason: actorRole === 'CUSTOMER' ? reason : null, cause: detail?.cause ?? null, fromTime: detail?.from ?? null, toTime: detail?.to ?? null,
}));

/**
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-037
 * @param {object} deposit  The deposit view of the deposit module.
 */
function receiptOf(record, deposit, showroom) {
  if (record.depositState !== DepositState.PAID || !deposit?.paidAt) return null;
  return {
    code: deposit.depositCode, amountVnd: deposit.depositAmount, paidAt: deposit.paidAt, method: deposit.paymentProvider,
    reference: deposit.paymentReference ?? null, holdUntil: deposit.expiresAt, showroom,
  };
}

/** The policy to read now, or the one accepted with the deposit, word for word. */
function policyOf(deposit, agreement, offered) {
  if (agreement) return { ...viewOfPolicy(agreement), acceptedAt: agreement.acceptedAt, channel: agreement.channel, intact: isIntact(agreement) };
  return offered ? { ...offered.content, version: offered.version, acceptedAt: null } : null;
}

/** @param {{ deposit?: object|null, agreement?: object|null, offered?: object|null, showroom: object }} parts */
export function customerDetail(record, { deposit = null, agreement = null, offered = null, showroom }) {
  const base = record.refundBaseAt ?? record.scheduledAt;
  return {
    ...summary(record), contactPhone: record.contactPhone, desiredPriceVnd: record.desiredPriceVnd, note: record.note,
    deposit, refundableUntil: record.depositState === DepositState.PAID ? refundDeadline(new Date(base)).toISOString() : null,
    policy: policyOf(deposit, agreement, offered), receipt: receiptOf(record, deposit, showroom), showroom,
    history: customerHistory(record.history),
  };
}

export function staffDetail(record, parts) {
  return {
    ...customerDetail(record, parts), customer: parts.customer ?? null, reviewRequired: Boolean(record.reviewRequired),
    createdByStaff: record.createdBy?.role !== 'CUSTOMER',
    policySlips: (record.policySlips ?? []).map(({ id, policyVersion, uploadedAt }) => ({ id, policyVersion, uploadedAt })),
    history: record.history.map(({ action, at, actorName, actorRole, from, to, reason, detail }) => ({
      action, at, actorName, actorRole, from, to, reason, cause: detail?.cause ?? null, assigneeName: detail?.assigneeName ?? null,
      fromTime: detail?.from ?? null, toTime: detail?.to ?? null,
    })),
  };
}

/**
 * @file helpers/purchase_requests/domain/holdTime.js
 * @description How long a deposit keeps the car, measured against the visit. Vietnam time.
 */

import { startOfVnDay } from '../../appointments/appointmentSlotRules.js';
import { purchaseError } from './status.js';

const hourMs = 3600000;
const dayMs = 24 * hourMs;
export const MAX_DAYS_BEFORE_VISIT = 7;
export const REFUND_HOURS_BEFORE_VISIT = 12;

/** @ears .sdd/features/car-purchase/SPEC.md#REQ-020 */
export const unpaidHoldUntil = (now, visitAt, holdMs) => new Date(Math.min(now.getTime() + holdMs, visitAt.getTime()));

/**
 * The last moment of the visit day.
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-021
 */
export const paidHoldUntil = visitAt => new Date(startOfVnDay(visitAt).getTime() + dayMs - 1);

export const refundDeadline = visitAt => new Date(visitAt.getTime() - REFUND_HOURS_BEFORE_VISIT * hourMs);

/**
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-019
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-038
 */
export function assertDepositTime(now, visitAt) {
  if (visitAt.getTime() <= now.getTime()) throw purchaseError('PURCHASE_VISIT_PASSED');
  if (visitAt.getTime() - now.getTime() > MAX_DAYS_BEFORE_VISIT * dayMs) throw purchaseError('VISIT_TOO_FAR_FOR_DEPOSIT');
}

/**
 * The visit time the refund deadline counts from once a paid visit moves: asking for the change
 * inside the last 12 hours does not win the deadline back, and an earlier visit never takes away
 * time the customer agreed to.
 */
export const refundBaseAfterMove = (base, movedTo, now) => (now > refundDeadline(base) || movedTo < base ? base : movedTo);

/**
 * @file helpers/sell_requests/domain/inspectionDeadline.js
 * @description When the second appraisal has to be finished: the day the car arrived, or a later
 * day the customer was told about because the car needs a closer look.
 */

import { normalizeNote } from './quote.js';
import { sellRequestError } from './status.js';
import { closingTime, daysAheadOf, isRealDay, noonOf } from './visitTime.js';

export const MAX_DELAY_DAYS = 14;

/**
 * Unreadable opening hours never stop a car from being taken in.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-182
 */
export async function findInspectionDueAt(arrivedAt, businessHours) {
  try {
    return closingTime(arrivedAt, await businessHours());
  } catch (error) {
    console.error(`Inspection deadline was not set: ${error?.name ?? 'Error'}`);
    return null;
  }
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-183 */
export function buildDelay({ reason, resultDate, carStays }, { now, businessHours }) {
  const note = normalizeNote(reason);
  if (!note) throw sellRequestError('REASON_REQUIRED');
  if (!isRealDay(resultDate)) throw sellRequestError('VALIDATION_ERROR', ['resultDate']);
  const resultDay = noonOf(resultDate);
  const daysAhead = daysAheadOf(resultDay, now);
  const dueAt = closingTime(resultDay, businessHours);
  if (daysAhead < 1 || daysAhead > MAX_DELAY_DAYS || !dueAt) throw sellRequestError('VALIDATION_ERROR', ['resultDate']);
  return { dueAt, delay: { reason: note, carStays, at: new Date(now).toISOString() } };
}

export const inspectionDueAtOf = ({ inspection }) => inspection?.dueAt ?? null;

/** Who recorded it is in the staff history, never here: the customer reads this too. */
export function inspectionDelayOf({ inspection }) {
  if (!inspection?.delay) return null;
  const { reason, carStays, at } = inspection.delay;
  return { reason, carStays, at };
}

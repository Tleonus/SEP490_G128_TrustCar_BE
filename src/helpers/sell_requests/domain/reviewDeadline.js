/**
 * @file helpers/sell_requests/domain/reviewDeadline.js
 * @description When the customer can expect the first appraisal, and when either appraisal is late.
 */

import { inspectionDueAtOf } from './inspectionDeadline.js';
import { closingTime, dayMs } from './visitTime.js';
import { SellRequestStatus } from './status.js';

export const REVIEW_WORKING_DAYS = 3;
const MAX_DAYS_SEARCHED = 14;
const waiting = new Set([SellRequestStatus.SUBMITTED, SellRequestStatus.IN_REVIEW]);

/**
 * Closing time of the third working day after `from`, or null when the showroom has too few open
 * days ahead.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-169
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-170
 */
export function reviewDueAt(from, businessHours) {
  let remaining = REVIEW_WORKING_DAYS;
  for (let day = 1; day <= MAX_DAYS_SEARCHED; day += 1) {
    const closes = closingTime(from + day * dayMs, businessHours);
    if (closes !== null) remaining -= 1;
    if (remaining === 0) return closes;
  }
  return null;
}

/**
 * Unreadable opening hours never stop a request from being taken in.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-170
 */
export async function findReviewDueAt(from, businessHours) {
  try {
    return reviewDueAt(from, await businessHours());
  } catch (error) {
    console.error(`Review deadline was not set: ${error?.name ?? 'Error'}`);
    return null;
  }
}

/** Being late is only shown; it never changes the request. */
const dueAtOf = record => {
  if (record.status === SellRequestStatus.INSPECTING) return inspectionDueAtOf(record);
  return waiting.has(record.status) ? record.reviewDueAt : null;
};

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-171
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-184
 */
export function isOverdue(record, now) {
  const due = dueAtOf(record);
  return Boolean(due) && now > Date.parse(due);
}

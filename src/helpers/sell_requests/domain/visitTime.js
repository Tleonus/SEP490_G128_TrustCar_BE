/**
 * @file helpers/sell_requests/domain/visitTime.js
 * @description Decides when a customer may bring the car in: the next day to 30 days ahead,
 * inside showroom opening hours. Everything is judged in Vietnam time (UTC+7, no DST).
 */

import { sellRequestError } from './status.js';

export const MAX_DAYS_AHEAD = 30;

const dayMs = 86400000;
const vietnamOffsetMs = 7 * 3600000;

/** Shifted so that the UTC getters read Vietnam wall-clock values. */
const vietnamClock = ms => new Date(ms + vietnamOffsetMs);
const dayNumber = ms => Math.floor((ms + vietnamOffsetMs) / dayMs);
const dateKey = ms => vietnamClock(ms).toISOString().slice(0, 10);

/** Holidays are stored as `YYYY-MM-DD` or as the ISO instant of that day. */
const holidayKey = value => (value.length === 10 ? value : dateKey(Date.parse(value)));

function isOpenAt(ms, { weeklySchedule = [], holidays = [] } = {}) {
  const clock = vietnamClock(ms);
  const day = weeklySchedule.find(item => item.dayOfWeek === clock.getUTCDay());
  if (!day?.isOpen || !day.openTime || !day.closeTime) return false;
  if (holidays.some(value => holidayKey(value) === dateKey(ms))) return false;
  const time = clock.toISOString().slice(11, 16);
  return time >= day.openTime && time < day.closeTime;
}

/**
 * Returns the visit time as a UTC ISO string.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-022
 */
export function resolveVisitTime(value, { now, businessHours }) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms)) throw sellRequestError('VALIDATION_ERROR');
  const daysAhead = dayNumber(ms) - dayNumber(now);
  if (daysAhead < 1 || daysAhead > MAX_DAYS_AHEAD || !isOpenAt(ms, businessHours)) {
    throw sellRequestError('VALIDATION_ERROR');
  }
  return new Date(ms).toISOString();
}

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-024
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-025
 */
export function requireBeforeVisit(visit, now) {
  if (!visit || now >= Date.parse(visit.scheduledAt)) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
}

/**
 * @file helpers/sell_requests/domain/visitTime.js
 * @description Decides when a customer may bring the car in: the next day to 30 days ahead,
 * inside showroom opening hours. Everything is judged in Vietnam time (UTC+7, no DST).
 */

import { sellRequestError } from './status.js';

export const MAX_DAYS_AHEAD = 30;
/** A visit takes about this long, and the customer gets the result before leaving. */
export const VISIT_MINUTES = 120;

export const dayMs = 86400000;
const vietnamOffsetMs = 7 * 3600000;

/** Shifted so that the UTC getters read Vietnam wall-clock values. */
const vietnamClock = ms => new Date(ms + vietnamOffsetMs);
const dayNumber = ms => Math.floor((ms + vietnamOffsetMs) / dayMs);
/** Vietnam calendar days from `now` to `ms`. */
export const daysAheadOf = (ms, now) => dayNumber(ms) - dayNumber(now);
/** Vietnam calendar day, `YYYY-MM-DD`. */
export const dateKey = ms => vietnamClock(ms).toISOString().slice(0, 10);

/** Holidays are stored as `YYYY-MM-DD` or as the ISO instant of that day. */
const holidayKey = value => (value.length === 10 ? value : dateKey(Date.parse(value)));

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

const startOfDay = date => (datePattern.test(date ?? '') ? Date.parse(`${date}T00:00:00.000Z`) - vietnamOffsetMs : NaN);

/** The middle of that Vietnam day. */
export const noonOf = date => startOfDay(date) + dayMs / 2;

/** The last millisecond of the Vietnam day `days` after the one around `ms`, as a UTC ISO string. */
export const endOfDayAfter = (ms, days) => new Date((dayNumber(ms) + days + 1) * dayMs - vietnamOffsetMs - 1).toISOString();

/** False for days such as `2026-02-31`. */
export function isRealDay(date) {
  const start = startOfDay(date);
  return Number.isFinite(start) && dateKey(start) === date;
}

/**
 * The UTC instants a Vietnam calendar day starts and ends at.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-045
 */
export function visitDayRange(date) {
  if (!isRealDay(date)) throw sellRequestError('VALIDATION_ERROR');
  const start = startOfDay(date);
  return { from: new Date(start).toISOString(), to: new Date(start + dayMs).toISOString() };
}

/** Opening hours of the Vietnam day around `ms`, or null on a closed day or a holiday. */
function openDayAt(ms, { weeklySchedule = [], holidays = [] } = {}) {
  const day = weeklySchedule.find(item => item.dayOfWeek === vietnamClock(ms).getUTCDay());
  if (!day?.isOpen || !day.openTime || !day.closeTime) return null;
  return holidays.some(value => holidayKey(value) === dateKey(ms)) ? null : day;
}

/**
 * Closing time of that Vietnam day as a UTC ISO string, or null when the showroom is closed.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-169
 */
export function closingTime(ms, businessHours) {
  const day = openDayAt(ms, businessHours);
  return day && new Date(Date.parse(`${dateKey(ms)}T${day.closeTime}:00.000Z`) - vietnamOffsetMs).toISOString();
}

/** The visit has to start late enough to be open and early enough to finish before closing. */
function fitsVisit(ms, businessHours) {
  const closes = closingTime(ms, businessHours);
  if (closes === null) return false;
  const time = vietnamClock(ms).toISOString().slice(11, 16);
  return time >= openDayAt(ms, businessHours).openTime && ms + VISIT_MINUTES * 60000 <= Date.parse(closes);
}

/**
 * Returns the visit time as a UTC ISO string.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-022
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-181
 */
export function resolveVisitTime(value, { now, businessHours }) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms)) throw sellRequestError('VALIDATION_ERROR');
  const daysAhead = daysAheadOf(ms, now);
  if (daysAhead < 1 || daysAhead > MAX_DAYS_AHEAD || !fitsVisit(ms, businessHours)) {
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

/**
 * The car may arrive any time from the start of the booked day.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-046
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-048
 */
export function requireVisitDay(visit, now) {
  if (dayNumber(now) < dayNumber(Date.parse(visit.scheduledAt))) throw sellRequestError('VISIT_TIME_MISMATCH');
}

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-047
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-048
 */
export function requireVisitPassed(visit, now) {
  if (now <= Date.parse(visit.scheduledAt)) throw sellRequestError('VISIT_TIME_MISMATCH');
}

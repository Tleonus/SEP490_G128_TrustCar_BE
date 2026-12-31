/**
 * @file helpers/sell_requests/domain/fieldRules.js
 * @description What a typed value must look like before it may leave the draft: plate, chassis and
 * engine numbers, owner name, price range, year and mileage. Pure: no database, no clock.
 */

import { isValidVIN } from '../../../utils/validators.js';
import { dateKey } from './visitTime.js';

export const PRICE_LIMITS = Object.freeze({ minVnd: 10000000, maxVnd: 100000000000 });
export const MAX_MILEAGE = 2000000;
export const MIN_YEAR = 1980;

/** Stricter than the shared motorcycle and car pattern, which also takes three or seven digits. */
const platePattern = /^\d{2}[A-Z]{1,2}\d{4,5}$/;
const enginePattern = /^(?=.*\d)[A-Z0-9 *-]{5,30}$/;

/** The same number written with or without spaces, dots and dashes. */
export const plainId = value => value.toUpperCase().replace(/[\s.-]/g, '');

/**
 * Each check gets a value already trimmed and in upper case.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-146
 */
export const vehicleIdRules = Object.freeze({
  plate: value => platePattern.test(plainId(value)),
  vin: isValidVIN,
  engineNumber: value => enginePattern.test(value),
});

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-150 */
export const isOwnerName = value => (value.match(/\p{L}/gu) ?? []).length >= 2;

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-150 */
export const isModelYear = (value, now) => value >= MIN_YEAR && value <= Number(dateKey(now).slice(0, 4));

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-148 */
export const isMarketPrice = value => (
  Number.isSafeInteger(value) && value >= PRICE_LIMITS.minVnd && value <= PRICE_LIMITS.maxVnd
);

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-149 */
export const isMileage = value => Number.isSafeInteger(value) && value >= 0 && value <= MAX_MILEAGE;

/** Names of the filled-in fields whose value breaks its rule. */
export const brokenRules = (values, rules) => Object.keys(rules)
  .filter(field => values[field] !== null && !rules[field](values[field]));

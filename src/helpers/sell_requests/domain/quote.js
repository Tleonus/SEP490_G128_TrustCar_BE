/**
 * @file helpers/sell_requests/domain/quote.js
 * @description Reference price range and quote versions of a sell request. Money is whole VND.
 */

import { isMarketPrice } from './fieldRules.js';
import { sellRequestError } from './status.js';

export const MAX_QUOTES = 20;
export const MAX_NOTE_LENGTH = 1000;
export const QUOTE_NOTICE = 'Giá tham khảo, chưa phải cam kết mua.';

export const isPrice = value => Number.isSafeInteger(value) && value > 0;

/**
 * A draft may miss one or both prices; a quote may not.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-011
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-014
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-148
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-153
 */
export function normalizeRange(range, { complete = false } = {}) {
  const minVnd = range?.minVnd ?? null;
  const maxVnd = range?.maxVnd ?? null;
  const isValid = complete ? isMarketPrice : value => value === null || isPrice(value);
  const wrong = Object.entries({ minVnd, maxVnd }).filter(([, value]) => !isValid(value)).map(([field]) => field);
  if (complete && wrong.length === 0 && minVnd > maxVnd) wrong.push('maxVnd');
  if (wrong.length > 0) throw sellRequestError('VALIDATION_ERROR', wrong);
  return { minVnd, maxVnd };
}

export function normalizeNote(note) {
  if (note === undefined || note === null) return null;
  if (typeof note !== 'string' || note.trim().length > MAX_NOTE_LENGTH) throw sellRequestError('VALIDATION_ERROR', ['note']);
  return note.trim() || null;
}

export const latestQuote = record => record.quotes?.at(-1) ?? null;

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-015
 */
export function nextQuoteVersion(record) {
  const version = (latestQuote(record)?.version ?? 0) + 1;
  if (version > MAX_QUOTES) throw sellRequestError('VALIDATION_ERROR');
  return version;
}

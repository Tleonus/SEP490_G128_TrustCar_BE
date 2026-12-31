/**
 * @file helpers/sell_requests/domain/quote.js
 * @description The showroom's reference price and quote versions of a sell request. Money is whole VND.
 */

import { isMarketPrice } from './fieldRules.js';
import { sellRequestError } from './status.js';

export const MAX_QUOTES = 20;
export const MAX_NOTE_LENGTH = 1000;
export const QUOTE_NOTICE = 'Giá tham khảo, chưa phải cam kết mua.';

export const isPrice = value => Number.isSafeInteger(value) && value > 0;

/**
 * The one price the showroom has in mind. A draft may miss it; a quote may not.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-011
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-153
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-158
 */
export function normalizePrice(priceVnd = null, { complete = false } = {}) {
  const isValid = complete ? isMarketPrice(priceVnd) : priceVnd === null || isPrice(priceVnd);
  if (!isValid) throw sellRequestError('VALIDATION_ERROR', ['priceVnd']);
  return priceVnd;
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

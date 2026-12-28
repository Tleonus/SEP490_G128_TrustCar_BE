/**
 * @file helpers/sell_requests/domain/quote.js
 * @description Reference price range and quote versions of a sell request. Money is whole VND.
 */

import { sellRequestError } from './status.js';

export const MAX_QUOTES = 20;
export const MAX_NOTE_LENGTH = 1000;
export const QUOTE_NOTICE = 'Giá tham khảo, chưa phải cam kết mua.';

export const isPrice = value => Number.isSafeInteger(value) && value > 0;

/**
 * A draft may miss one or both prices; a quote may not.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-011
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-014
 */
export function normalizeRange(range, { complete = false } = {}) {
  const minVnd = range?.minVnd ?? null;
  const maxVnd = range?.maxVnd ?? null;
  const valid = [minVnd, maxVnd].every(value => (value === null ? !complete : isPrice(value)));
  if (!valid || (complete && minVnd > maxVnd)) throw sellRequestError('VALIDATION_ERROR');
  return { minVnd, maxVnd };
}

export function normalizeNote(note) {
  if (note === undefined || note === null) return null;
  if (typeof note !== 'string' || note.trim().length > MAX_NOTE_LENGTH) throw sellRequestError('VALIDATION_ERROR');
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

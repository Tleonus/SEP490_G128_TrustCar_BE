/**
 * @file helpers/sell_requests/domain/reappraisal.js
 * @description A customer who disagrees with the first appraisal may ask for it again, a limited
 * number of times and always with a reason.
 */

import { isMarketPrice } from './fieldRules.js';
import { latestQuote, normalizeNote } from './quote.js';
import { ChecklistResult } from './score.js';
import { sellRequestError } from './status.js';

export const MAX_REAPPRAISALS = 2;
const MIN_REASON_LENGTH = 10;

export const reappraisalsOf = record => record.reappraisals ?? [];

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-172
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-173
 */
export function nextReappraisal(record, { reason, desiredPriceVnd = null, at }) {
  const earlier = reappraisalsOf(record);
  if (earlier.length >= MAX_REAPPRAISALS) throw sellRequestError('REAPPRAISAL_LIMIT_REACHED');
  const text = normalizeNote(reason);
  if (!text) throw sellRequestError('REASON_REQUIRED', ['reason']);
  if (text.length < MIN_REASON_LENGTH) throw sellRequestError('VALIDATION_ERROR', ['reason']);
  if (desiredPriceVnd !== null && !isMarketPrice(desiredPriceVnd)) throw sellRequestError('VALIDATION_ERROR', ['desiredPriceVnd']);
  return {
    number: earlier.length + 1, quoteVersion: latestQuote(record).version, reason: text, at,
    desiredPriceVnd: desiredPriceVnd ?? record.input.desiredPriceVnd, previousPriceVnd: record.input.desiredPriceVnd,
  };
}

/**
 * Staff start from what they sent last time. Results sent before scores existed are left open.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-172
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-179
 */
export function draftFromQuote({ checklist, note = null, priceVnd = null }) {
  return {
    checklist: checklist.map(({ id, label, score = null, result, note: itemNote = null }) => ({
      id, label, score, result: score !== null || result === ChecklistResult.NEEDS_VISIT ? result : null, note: itemNote,
    })),
    note, priceVnd,
  };
}

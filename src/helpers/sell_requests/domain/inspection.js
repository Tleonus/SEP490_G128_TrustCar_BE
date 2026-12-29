/**
 * @file helpers/sell_requests/domain/inspection.js
 * @description The second appraisal, done with the car at the showroom: which items are checked,
 * what a draft may hold, and what a finished result must hold. Staff decide the outcome; nothing
 * here turns failed items into a verdict.
 */

import { ChecklistResult } from './checklist.js';
import { isPrice, latestQuote, normalizeNote } from './quote.js';
import { sellRequestError } from './status.js';

export const MAX_INSPECTION_ITEMS = 100;
export const MAX_PHOTOS_PER_ITEM = 3;
export const MAX_INSPECTION_PHOTOS = 60;
export const MAX_MILEAGE = 5000000;

const results = new Set([ChecklistResult.PASS, ChecklistResult.FAIL]);
const conclusions = results;
const invalid = () => sellRequestError('VALIDATION_ERROR');

/**
 * Items of the showroom's current form, then those the first appraisal failed or left for a
 * closer look, so they are checked again on the car itself.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-050
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-143
 */
export function buildInspectionItems(template, record) {
  const firstResults = new Map((latestQuote(record)?.checklist ?? []).map(item => [item.id, item]));
  const items = template.groups.map(({ key, label }) => ({ id: key, label }));
  const known = new Set(items.map(({ id }) => id));
  for (const { id, label, result } of firstResults.values()) {
    if (result !== ChecklistResult.PASS && !known.has(id)) items.push({ id, label });
  }
  return items.slice(0, MAX_INSPECTION_ITEMS)
    .map(item => ({
      ...item, firstResult: firstResults.get(item.id)?.result ?? null, firstNote: firstResults.get(item.id)?.note ?? null,
    }));
}

function normalizeItems(items, input, complete) {
  if (!Array.isArray(input) || new Set(input.map(item => item?.id)).size !== input.length) throw invalid();
  const given = new Map(input.map(item => [item?.id, item]));
  if ([...given.keys()].some(id => !items.some(item => item.id === id))) throw invalid();
  return items.map(({ id }) => {
    const result = given.get(id)?.result ?? null;
    const note = normalizeNote(given.get(id)?.note);
    if (result === null ? complete : !results.has(result)) throw invalid();
    if (complete && result === ChecklistResult.FAIL && !note) throw invalid();
    return { id, result, note };
  });
}

const isMileage = value => Number.isSafeInteger(value) && value >= 0 && value <= MAX_MILEAGE;

/**
 * A draft may be partial; `complete` is what an offer needs.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-051
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-053
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-055
 */
export function normalizeInspection(items, input, { complete = false } = {}) {
  const { mileage = null, priceVnd = null, conclusion = null } = input;
  if (mileage === null ? complete : !isMileage(mileage)) throw invalid();
  if (priceVnd === null ? complete : !isPrice(priceVnd)) throw invalid();
  if (conclusion !== null && !conclusions.has(conclusion)) throw invalid();
  return { mileage, priceVnd, conclusion, note: normalizeNote(input.note), items: normalizeItems(items, input.items, complete) };
}

/** Refuses before the file is stored. */
export function requirePhotoRoom({ items, photos }, itemId) {
  if (!items.some(({ id }) => id === itemId) || photos.length >= MAX_INSPECTION_PHOTOS ||
      photos.filter(photo => photo.itemId === itemId).length >= MAX_PHOTOS_PER_ITEM) throw invalid();
}

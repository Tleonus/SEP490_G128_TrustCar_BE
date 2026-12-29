/**
 * @file helpers/sell_requests/domain/checklist.js
 * @description Checklist of the first appraisal: one item for each photo item the customer sent,
 * edited by staff, complete only when every item has a score or needs a visit.
 */

import { normalizeNote } from './quote.js';
import { ChecklistResult, judge } from './score.js';
import { sellRequestError } from './status.js';

export const MAX_CHECKLIST_ITEMS = 50;
export const MAX_ITEM_LABEL_LENGTH = 200;

const idPattern = /^[A-Za-z0-9_-]{1,120}$/;

/**
 * The first appraisal judges the photos. A request without photos keeps the showroom criteria, and
 * older templates without criteria the condition questions the customer answered.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-009
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-139
 */
export function buildChecklist({ criteria, fields } = {}, photoItems = []) {
  const source = [photoItems, criteria ?? []].find(items => items.length)
    ?? (fields ?? []).filter(field => field.type === 'SINGLE_CHOICE');
  return source.slice(0, MAX_CHECKLIST_ITEMS).map(({ id, label }) => ({ id, label, score: null, result: null, note: null }));
}

/**
 * Keeps only known properties. `complete` is required before the result can go to the customer;
 * then every photo item must be judged and an item scored below 5 must say why. Items named by staff are
 * free, photo items keep their own label.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-011
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-161
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-162
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-142
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-153
 */
export function normalizeChecklist(items, { complete = false, photoItems = [] } = {}) {
  const invalid = () => sellRequestError('VALIDATION_ERROR', ['checklist']);
  if (!Array.isArray(items) || items.length > MAX_CHECKLIST_ITEMS || (complete && items.length === 0)) throw invalid();
  const photoLabels = new Map(photoItems.map(({ id, label }) => [id, label]));
  const seen = new Set();
  const checklist = Array.from(items, item => {
    const label = typeof item?.label === 'string' ? item.label.trim() : '';
    const judged = judge(item ?? {}, { allowVisit: true });
    const note = normalizeNote(item?.note);
    if (typeof item?.id !== 'string' || !idPattern.test(item.id) || seen.has(item.id) ||
        !label || label.length > MAX_ITEM_LABEL_LENGTH ||
        !judged || (complete && judged.result === null) ||
        (complete && judged.result === ChecklistResult.FAIL && !note)) throw invalid();
    seen.add(item.id);
    return { id: item.id, label: photoLabels.get(item.id) ?? label, ...judged, note };
  });
  if (complete && photoItems.some(({ id }) => !seen.has(id))) throw invalid();
  return checklist;
}

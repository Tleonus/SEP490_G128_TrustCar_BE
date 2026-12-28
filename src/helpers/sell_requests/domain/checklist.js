/**
 * @file helpers/sell_requests/domain/checklist.js
 * @description Inspection checklist of a sell request: built from the customer's assessment,
 * edited by staff, complete only when every item has a result.
 */

import { sellRequestError } from './status.js';

export const ChecklistResult = Object.freeze({
  PASS: 'PASS',
  FAIL: 'FAIL',
  NEEDS_VISIT: 'NEEDS_VISIT',
});

export const MAX_CHECKLIST_ITEMS = 50;
export const MAX_ITEM_LABEL_LENGTH = 200;

const results = new Set(Object.values(ChecklistResult));
const idPattern = /^[A-Za-z0-9_-]{1,120}$/;

/**
 * Criteria are what the showroom judges. Older templates without criteria fall back to the
 * condition questions the customer answered.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-009
 */
export function buildChecklist({ criteria, fields } = {}) {
  const source = criteria?.length
    ? criteria
    : (fields ?? []).filter(field => field.type === 'SINGLE_CHOICE');
  return source.slice(0, MAX_CHECKLIST_ITEMS).map(({ id, label }) => ({ id, label, result: null }));
}

/**
 * Keeps only known properties. `complete` is required before the result can go to the customer.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-011
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-012
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-014
 */
export function normalizeChecklist(items, { complete = false } = {}) {
  const invalid = () => sellRequestError('VALIDATION_ERROR');
  if (!Array.isArray(items) || items.length > MAX_CHECKLIST_ITEMS || (complete && items.length === 0)) throw invalid();
  const seen = new Set();
  return Array.from(items, item => {
    const label = typeof item?.label === 'string' ? item.label.trim() : '';
    const result = item?.result ?? null;
    if (typeof item?.id !== 'string' || !idPattern.test(item.id) || seen.has(item.id) ||
        !label || label.length > MAX_ITEM_LABEL_LENGTH ||
        (result === null ? complete : !results.has(result))) throw invalid();
    seen.add(item.id);
    return { id: item.id, label, result };
  });
}

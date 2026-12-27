/**
 * @file helpers/sell_requests/views.js
 * @description What each side may see. Views list every returned property, so a new stored field
 * stays private until it is added here.
 */

import { latestQuote, QUOTE_NOTICE } from './domain/quote.js';
import { SellRequestAction } from './domain/status.js';

const { SAVE_REVIEW, REASSIGN } = SellRequestAction;
const internalActions = new Set([SAVE_REVIEW, REASSIGN]);
const vehicleFields = ['make', 'model', 'variant', 'year', 'mileage'];

const vehicleOf = record => {
  const answers = record.assessmentSnapshot?.submission?.answers ?? {};
  return Object.fromEntries(vehicleFields.map(field => [field, answers[field] ?? null]));
};
const visitOf = ({ visit }) => (visit ? { scheduledAt: visit.scheduledAt } : null);
const checklistOf = items => items.map(({ id, label, result }) => ({ id, label, result }));
const rangeOf = range => ({ minVnd: range?.minVnd ?? null, maxVnd: range?.maxVnd ?? null });

function summary(record) {
  const { id, code, status, version, receivedAt, updatedAt } = record;
  return { id, code, status, version, receivedAt, updatedAt, vehicle: vehicleOf(record), visit: visitOf(record) };
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-007 */
export const customerSummary = summary;

/**
 * No price suggestion, draft, staff name or internal history reaches the customer.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-007
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-016
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-020
 */
export function customerDetail(record) {
  const quote = latestQuote(record);
  return {
    ...summary(record),
    assessmentId: record.input.assessmentId,
    contactPhone: record.input.contactPhone,
    desiredPriceVnd: record.input.desiredPriceVnd,
    quote: quote && {
      version: quote.version, quotedAt: quote.quotedAt, range: rangeOf(quote.range),
      checklist: checklistOf(quote.checklist), note: quote.note, notice: QUOTE_NOTICE,
    },
    closedReason: record.closedReason,
    milestones: record.history.filter(({ action }) => !internalActions.has(action))
      .map(({ at, action, to }) => ({ at, action, status: to })),
  };
}

export function staffSummary(record, customerName = null) {
  return { ...summary(record), customerName, assignee: record.assignee };
}

const optionLabel = (field, value) => field.config?.options?.find(option => option.id === value)?.label ?? value;

/** Answers in the order of the form; photos are listed separately as evidence. */
function answersOf({ fields = [], submission }) {
  const answers = submission?.answers ?? {};
  const known = new Map(fields.map(field => [field.id, field]));
  const order = [...known.keys(), ...Object.keys(answers).filter(id => !known.has(id))];
  return order.flatMap(id => {
    const field = known.get(id);
    const value = answers[id];
    if (value === undefined || value === null || field?.type === 'IMAGE' || (!field && Array.isArray(value))) return [];
    const shown = Array.isArray(value) ? value.map(item => optionLabel(field, item)) : optionLabel(field ?? {}, value);
    return [{ id, label: field?.label ?? id, value: shown }];
  });
}

const suggestionOf = ({ valuationSnapshot: saved }) => saved && {
  range: rangeOf(saved.range), asOf: saved.asOf, policyVersion: saved.policyVersion, priceType: saved.priceType ?? null,
};

/**
 * Photos in the order of the form, and the optional ones the customer left out.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-040
 */
function photosOf({ fields = [], evidence = [] }) {
  const items = fields.filter(({ type }) => type === 'IMAGE');
  const position = new Map(items.map(({ id }, index) => [id, index]));
  const labels = new Map(items.map(({ id, label }) => [id, label]));
  const sent = new Set(evidence.map(({ fieldId }) => fieldId));
  const placeOf = ({ fieldId }) => position.get(fieldId) ?? items.length;
  return {
    evidence: evidence.toSorted((a, b) => placeOf(a) - placeOf(b))
      .map(({ id, fieldId }) => ({ id, fieldId, label: labels.get(fieldId) ?? fieldId })),
    photosNotSent: items.filter(({ id, required }) => !required && !sent.has(id)).map(({ id, label }) => ({ id, label })),
  };
}

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-005
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-041
 */
export function staffDetail(record, customerName = null) {
  const snapshot = record.assessmentSnapshot;
  return {
    ...staffSummary(record, customerName),
    contactPhone: record.input.contactPhone,
    desiredPriceVnd: record.input.desiredPriceVnd,
    assessment: {
      templateKey: snapshot.templateKey, submittedAt: snapshot.submittedAt,
      status: snapshot.submission.assessment.status, score: snapshot.submission.assessment.score ?? null,
      answers: answersOf(snapshot),
      ...photosOf(snapshot),
    },
    suggestion: suggestionOf(record),
    draft: record.draft,
    quotes: record.quotes,
    closedReason: record.closedReason,
    history: record.history.map(({ at, action, actorName, actorRole, from, to, reason, detail }) => (
      { at, action, actorName, actorRole, from, to, reason, detail }
    )),
  };
}

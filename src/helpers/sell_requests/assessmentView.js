/**
 * @file helpers/sell_requests/assessmentView.js
 * @description What staff read from the customer's self-assessment: the plain list of answers,
 * the same answers grouped as the customer entered them, and the photos.
 */

import { FieldGroup } from '../customer_cpo/domain/selfAssessmentCatalog.js';
import { photoGuideOf } from './domain/photoGuide.js';

const { VEHICLE, SELF, SELF_OTHER, PHOTO, PHOTO_OTHER } = FieldGroup;
const optionLabel = (field, value) => field.config?.options?.find(option => option.id === value)?.label ?? value;
const isBlank = value => value === undefined || value === null;

/** Answers in the order of the form; photos are listed separately as evidence. */
export function answersOf({ fields = [], submission }) {
  const answers = submission?.answers ?? {};
  const known = new Map(fields.map(field => [field.id, field]));
  const order = [...known.keys(), ...Object.keys(answers).filter(id => !known.has(id))];
  return order.flatMap(id => {
    const field = known.get(id);
    const value = answers[id];
    if (isBlank(value) || field?.type === 'IMAGE' || (!field && Array.isArray(value))) return [];
    const shown = Array.isArray(value) ? value.map(item => optionLabel(field, item)) : optionLabel(field ?? {}, value);
    return [{ id, label: field?.label ?? id, value: shown }];
  });
}

const shownAnswer = (field, answers) => (field && !isBlank(answers[field.id]) ? optionLabel(field, answers[field.id]) : null);

/** Fields that belong to one numbered place, by what each holds: name, result, note or photos. */
function placesOf(fields, group) {
  const places = new Map();
  for (const field of fields) {
    if (field.group === group) places.set(field.slot, { ...places.get(field.slot), [field.part]: field });
  }
  return [...places.values()];
}

function otherCriteriaOf(fields, answers) {
  return placesOf(fields, SELF_OTHER).flatMap(({ name, result, note }) => {
    const label = shownAnswer(name, answers);
    return label ? [{ id: name.id, label, result: shownAnswer(result, answers), note: shownAnswer(note, answers) }] : [];
  });
}

/**
 * One item per comment. A request stores the form as the customer saw it, so a form sent while
 * ratings were asked still has its rating questions: those keep one item, named after the question.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-136
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-138
 */
function criteriaOf(fields, answers) {
  const isSelf = part => field => field.group === SELF && field.part === part;
  const asked = field => !field.retired || !isBlank(answers[field.id]);
  const ratings = new Map(fields.filter(isSelf('result')).filter(asked).map(field => [field.id, field]));
  const seen = new Set();
  return fields.filter(isSelf('note')).flatMap(field => {
    const rating = ratings.get(field.about);
    if (rating && seen.has(rating.id)) return [];
    if (rating) seen.add(rating.id);
    const { id, label } = rating ?? field;
    const result = shownAnswer(rating, answers);
    const note = shownAnswer(field, answers);
    return [{ id, label, result, note, assessed: result !== null || note !== null }];
  });
}

/**
 * Requests sent before the form had groups return null here, and staff read the plain list.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-132
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-133
 */
export function assessmentGroups({ fields = [], submission }) {
  const answers = submission?.answers ?? {};
  if (!fields.some(({ group }) => group === VEHICLE)) return { vehicle: null, criteria: null, otherCriteria: null };
  return {
    vehicle: fields.filter(field => field.group === VEHICLE && !isBlank(answers[field.id])).map(field => ({
      id: field.id, label: field.label, value: shownAnswer(field, answers), unit: field.config?.unit ?? null,
    })),
    criteria: criteriaOf(fields, answers),
    otherCriteria: otherCriteriaOf(fields, answers),
  };
}

/**
 * Photos in the order of the form, and the optional ones the customer left out. Photos of other
 * parts carry the name the customer gave, and an unused place is not reported as missing.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-040
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-132
 */
export function photosOf({ fields = [], evidence = [], submission }) {
  const answers = submission?.answers ?? {};
  const items = fields.filter(({ type }) => type === 'IMAGE');
  const position = new Map(items.map(({ id }, index) => [id, index]));
  const given = new Map(placesOf(fields, PHOTO_OTHER).map(({ name, photos }) => [photos?.id, shownAnswer(name, answers)]));
  const labels = new Map(items.map(({ id, label }) => [id, given.get(id) ?? label]));
  const sent = new Set(evidence.map(({ fieldId }) => fieldId));
  const placeOf = ({ fieldId }) => position.get(fieldId) ?? items.length;
  return {
    evidence: evidence.toSorted((a, b) => placeOf(a) - placeOf(b))
      .map(({ id, fieldId }) => ({ id, fieldId, label: labels.get(fieldId) ?? fieldId })),
    photosNotSent: items.filter(({ id, required, group }) => !required && group !== PHOTO_OTHER && !sent.has(id))
      .map(({ id, label }) => ({ id, label })),
  };
}

/** What the customer wrote about a photo item, by the id of that item. */
const photoNotesOf = ({ fields = [], submission }) => new Map(fields
  .filter(({ group, part }) => part === 'note' && [PHOTO, PHOTO_OTHER].includes(group))
  .map(field => [field.about, shownAnswer(field, submission?.answers ?? {})]));

/**
 * One item for each part the customer photographed; the first appraisal judges these.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-139
 */
export function photoItemsOf(snapshot) {
  const items = new Map();
  for (const { id, fieldId, label } of photosOf(snapshot).evidence) {
    const item = items.get(fieldId) ?? { id: fieldId, label, photoIds: [] };
    item.photoIds.push(id);
    items.set(fieldId, item);
  }
  return [...items.values()];
}

/**
 * The photo items with what to look at and what the customer said about the same part.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-140
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-156
 */
export function photoReviewOf(snapshot) {
  const notes = photoNotesOf(snapshot);
  const comments = (assessmentGroups(snapshot).criteria ?? []).filter(({ assessed }) => assessed);
  return photoItemsOf(snapshot).map(item => {
    const { lookFor, comments: about } = photoGuideOf(item.id);
    const reported = comments.filter(({ label }) => about.includes(label));
    return { ...item, lookFor, customerNote: notes.get(item.id) ?? null, reported: reported.map(({ label, result, note }) => ({ label, result, note })) };
  });
}

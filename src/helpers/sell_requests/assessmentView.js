/**
 * @file helpers/sell_requests/assessmentView.js
 * @description What staff read from the customer's self-assessment: the plain list of answers,
 * the same answers grouped as the customer entered them, and the photos.
 */

import { FieldGroup } from '../customer_cpo/domain/selfAssessmentCatalog.js';

const { VEHICLE, SELF, SELF_OTHER, PHOTO_OTHER } = FieldGroup;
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
 * Requests sent before the form had groups return null here, and staff read the plain list.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-132
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-133
 */
export function assessmentGroups({ fields = [], submission }) {
  const answers = submission?.answers ?? {};
  if (!fields.some(({ group }) => group === VEHICLE)) return { vehicle: null, criteria: null, otherCriteria: null };
  const notes = new Map(fields.filter(({ about }) => about).map(field => [field.about, field]));
  return {
    vehicle: fields.filter(field => field.group === VEHICLE && !isBlank(answers[field.id])).map(field => ({
      id: field.id, label: field.label, value: shownAnswer(field, answers), unit: field.config?.unit ?? null,
    })),
    criteria: fields.filter(({ group, part }) => group === SELF && part === 'result').map(field => {
      const result = shownAnswer(field, answers);
      const note = shownAnswer(notes.get(field.id), answers);
      return { id: field.id, label: field.label, result, note, assessed: Boolean(result ?? note) };
    }),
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

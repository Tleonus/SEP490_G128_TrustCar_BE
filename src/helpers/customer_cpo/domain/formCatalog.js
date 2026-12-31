/**
 * @file helpers/customer_cpo/domain/formCatalog.js
 * @description Builds the whole self-assessment form from the configured questions and the
 * catalogs in code, and holds the rules that depend on several answers at once.
 */

import { QuestionType } from '../../inspections/domain/formDefinition.js';
import { PHOTO_CATALOG, withPhotoCatalog } from './photoCatalog.js';
import { commentIdsOf, describeCriterion, FieldGroup, OTHER_CRITERIA, OTHER_PHOTOS, photoNoteOf } from './selfAssessmentCatalog.js';
import { VEHICLE_CATALOG, VEHICLE_TYPE_FIELD, VEHICLE_TYPE_QUESTION } from './vehicleCatalog.js';

const VEHICLE_BASICS = new Set(['make', 'model', 'variant', 'year', 'mileage']);
const PHOTO_NOTES = Object.freeze(PHOTO_CATALOG.map(photoNoteOf));
const added = [VEHICLE_TYPE_QUESTION, ...VEHICLE_CATALOG, ...OTHER_CRITERIA, ...PHOTO_NOTES, ...OTHER_PHOTOS];

/** Questions the showroom scores, by the id of their answer. */
const criteriaByField = policy => new Map(Object.entries(policy.criteria ?? {})
  .filter(([, rule]) => typeof rule?.answerField === 'string')
  .map(([criterion, { answerField }]) => [answerField, criterion]));

/**
 * The configuration keeps its own questions; everything else comes from code, so a new question
 * never needs a change on a server. A configured question with a catalog id gives way to it.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-122
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-127
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-155
 */
export function withFormCatalog(policy) {
  const withPhotos = withPhotoCatalog(policy);
  if (!Array.isArray(withPhotos.fields)) return withPhotos;
  const criteria = criteriaByField(withPhotos);
  const reserved = new Set([...added.map(({ id }) => id), ...[...criteria.keys()].flatMap(commentIdsOf)]);
  const configured = withPhotos.fields.filter(field => !reserved.has(field?.id)).flatMap(field => {
    if (criteria.has(field?.id)) return describeCriterion(field, criteria.get(field.id));
    return VEHICLE_BASICS.has(field?.id) ? { ...field, group: FieldGroup.VEHICLE } : field;
  });
  const firstPhoto = configured.findIndex(field => field?.type === QuestionType.IMAGE);
  const [questions, photos] = [configured.slice(0, firstPhoto), configured.slice(firstPhoto)];
  return {
    ...withPhotos,
    fields: [VEHICLE_TYPE_QUESTION, ...questions, ...VEHICLE_CATALOG, ...OTHER_CRITERIA, ...photos, ...PHOTO_NOTES, ...OTHER_PHOTOS],
  };
}

/** Until a type is chosen, questions meant for some types only are not asked yet. */
const appliesTo = (field, type) => !field.appliesTo || field.appliesTo.includes(type);

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-124 */
export function applicableFields(fields, answers) {
  return fields.filter(field => appliesTo(field, answers?.[VEHICLE_TYPE_FIELD]));
}

/**
 * Drops answers to questions that do not fit the chosen type. Without a type nothing is dropped,
 * so a draft started before types existed stays whole.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-124
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-133
 */
export function withoutOtherTypes(fields, answers) {
  const type = answers?.[VEHICLE_TYPE_FIELD];
  if (type == null) return answers;
  const foreign = new Set(fields.filter(field => !appliesTo(field, type)).map(({ id }) => id));
  return Object.fromEntries(Object.entries(answers).filter(([id]) => !foreign.has(id)));
}

/**
 * Ratings are no longer asked. A draft that still holds one must not be scored or priced by it.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-135
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-137
 */
export function withoutRetired(fields, answers) {
  const retired = new Set(fields.filter(field => field.retired).map(({ id }) => id));
  return Object.fromEntries(Object.entries(answers).filter(([id]) => !retired.has(id)));
}

const catalogIds = new Set(added.map(({ id }) => id));

/**
 * The preliminary result judges only what the showroom configured. A blank catalog answer is
 * reported to the customer but never lowers the result.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-130
 */
export const configuredFieldIds = ids => ids.filter(id => !catalogIds.has(id));

const isFilled = value => (Array.isArray(value) ? value.length > 0 : value != null);

/**
 * Names of the customer's own criteria and photo parts that were filled in but left unnamed.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-129
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-131
 */
export function unnamedFieldIds(fields, answers) {
  const filled = new Set(fields.filter(field => field.slot && field.part !== 'name' && isFilled(answers[field.id]))
    .map(({ group, slot }) => `${group}:${slot}`));
  return fields.filter(({ id, group, slot, part }) => (
    part === 'name' && filled.has(`${group}:${slot}`) && !isFilled(answers[id])
  )).map(({ id }) => id);
}

export function namesRequiredError(fieldIds) {
  return Object.assign(new Error('Mục khác cần có tên.'), {
    code: 'VALIDATION_ERROR', statusCode: 422,
    errors: fieldIds.map(field => ({ field, message: 'Nhập tên cho mục này.' })),
  });
}

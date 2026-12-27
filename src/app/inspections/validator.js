import Joi from 'joi';
import { FuelType } from '../../constants/appConstants.js';
import { INSPECTION_LIMITS as limits, OVERVIEW_POSITIONS } from '../../config/inspectionChecklist.js';
import { CPO_CRITERIA, InspectionResult } from '../../helpers/inspections/domain/criteria.js';
import { criterionKeyMaxLength, criterionKeyPattern, TemplateProposalStatus } from '../../helpers/inspections/domain/criterionDefinition.js';

const revision = Joi.number().integer().min(1).strict().required();
const photo = Joi.string().trim().uri({ scheme: ['https'] }).max(500);
const note = Joi.string().trim().allow('').max(limits.NOTE_MAX_LENGTH);
const vehicleText = Joi.string().trim().allow('', null).max(limits.VEHICLE_TEXT_MAX_LENGTH);
const groupKeys = CPO_CRITERIA.map(({ key }) => key);

const templateKey = Joi.string().valid(FuelType.ELECTRIC, FuelType.GASOLINE);
export const templateKeyParams = Joi.object({ templateKey: templateKey.required() }).required();

export const certificateListQuery = Joi.object({
  search: Joi.string().trim().allow('').max(100),
  page: Joi.number().integer().min(1).max(10000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});
export const inspectionQueueQuery = certificateListQuery.keys({
  status: Joi.string().valid('NEW', 'FAILED', 'IN_PROGRESS', 'PENDING_APPROVAL'),
});

export const proposalDraftBody = Joi.object({
  baseRevision: revision,
  groups: Joi.array().min(1).unique('key').items(Joi.object({
    key: Joi.string().pattern(criterionKeyPattern).max(criterionKeyMaxLength).required(),
    label: Joi.string().required(),
    required: Joi.boolean().required(),
  })).required(),
}).required();
export const proposalCreateBody = proposalDraftBody.keys({ templateKey: templateKey.required() });
export const proposalListQuery = Joi.object({
  templateKey,
  status: Joi.string().valid(...Object.values(TemplateProposalStatus)),
  before: Joi.string().hex().length(24),
  limit: Joi.number().integer().min(1).max(100).default(20),
});
export const proposalSubmitBody = Joi.object({ publish: Joi.boolean().valid(true).required() }).required();

/** @ears .sdd/features/kan-6-cpo-inspection-checklist/SPEC.md#REQ-046 */
export const submitBody = Joi.object({ baseRevision: revision }).required();

const confirmedInfo = Joi.object({
  make: vehicleText,
  model: vehicleText,
  variant: vehicleText,
  color: vehicleText,
  year: Joi.number().integer().min(limits.MIN_YEAR).max(new Date().getFullYear() + 1).allow(null),
  mileage: Joi.number().integer().min(0).allow(null),
}).required();

const minorDefect = Joi.object({
  type: Joi.string().required(),
  location: Joi.string().trim().allow('').max(limits.VEHICLE_TEXT_MAX_LENGTH * 2),
  description: note,
  photos: Joi.array().items(photo).max(limits.MINOR_DEFECT_PHOTOS_MAX),
});

/** @ears .sdd/features/kan-6-cpo-inspection-checklist/SPEC.md#REQ-009 */
export const draftPatch = Joi.object({
  baseRevision: revision,
  odo: Joi.number().integer().min(0).strict(),
  results: Joi.array().unique('criterionId').items(Joi.object({
    criterionId: Joi.string().pattern(criterionKeyPattern).max(criterionKeyMaxLength).required(),
    outcome: Joi.string().valid(...Object.values(InspectionResult)).required(),
    note,
    evidenceImages: Joi.array().items(photo).max(limits.ITEM_PHOTOS_MAX),
  })),
  answers: Joi.array().items(Joi.object({
    questionId: Joi.string().required(),
    value: Joi.alternatives().try(Joi.string().allow(''), Joi.number().strict(), Joi.array().items(photo))
      .allow(null).required(),
  })),
  vehicleInfo: Joi.object({ confirmed: confirmedInfo }),
  overviewPhotos: Joi.object(Object.fromEntries(OVERVIEW_POSITIONS.map((position) => [position, photo.allow(null)]))),
  groups: Joi.array().max(groupKeys.length).unique('groupKey').items(Joi.object({
    groupKey: Joi.string().valid(...groupKeys).required(),
    note,
    photos: Joi.array().items(photo).max(limits.GROUP_PHOTOS_MAX),
    odometerPhoto: photo.allow(null),
    minorDefects: Joi.array().items(minorDefect).max(limits.MINOR_DEFECTS_MAX),
  })),
}).required();

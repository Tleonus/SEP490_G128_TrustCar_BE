import Joi from 'joi';
import { LeadStage, PAGINATION } from '../../constants/appConstants.js';
import { HOT_LEADS_MAX_LIMIT } from './scoring.constants.js';

// ── DTO Schemas ────────────────────────────────────────────────────────────

const listLeadsQuerySchema = Joi.object({
  page:       Joi.number().integer().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit:      Joi.number().integer().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
  stage:      Joi.string().valid(...Object.values(LeadStage)).optional(),
  assignedTo: Joi.string().pattern(/^[0-9a-fA-F]{24}$/).optional(),
  search:     Joi.string().trim().max(100).optional(),
  hasVehicle: Joi.string().valid('true', 'false').optional(),
});

const addNoteSchema = Joi.object({
  note: Joi.string().trim().min(1).max(2000).required().messages({
    'string.empty':  'Nội dung ghi chú không được để trống.',
    'any.required':  'Vui lòng nhập nội dung ghi chú.',
  }),
});

const hotLeadsQuerySchema = Joi.object({
  limit: Joi.number().integer().min(1).max(HOT_LEADS_MAX_LIMIT).default(20),
});

export {
  listLeadsQuerySchema,
  addNoteSchema,
  hotLeadsQuerySchema,
};

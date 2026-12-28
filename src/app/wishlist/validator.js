import Joi from 'joi';
import { PAGINATION } from '../../constants/appConstants.js';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

const MAX_SYNC_IDS = 50;

// ── DTO Schemas ────────────────────────────────────────────────────────────

const paginationQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: Joi.number().integer().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
});

const alertsQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: Joi.number().integer().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
  unreadOnly: Joi.boolean().default(false),
});

const saveCarSchema = Joi.object({
  carId: Joi.string()
    .trim()
    .pattern(OBJECT_ID_PATTERN)
    .required()
    .messages({
      'any.required':        'carId is required.',
      'string.empty':        'carId is required.',
      'string.pattern.base': 'carId must be a valid 24-character MongoDB ObjectId.',
    }),
  priceAlertEnabled: Joi.boolean().optional(),
});

const syncWishlistSchema = Joi.object({
  carIds: Joi.array()
    .items(
      Joi.string()
        .trim()
        .pattern(OBJECT_ID_PATTERN)
        .messages({
          'string.pattern.base': 'Each carId must be a valid 24-character MongoDB ObjectId.',
        })
    )
    .max(MAX_SYNC_IDS)
    .required()
    .messages({
      'any.required': 'carIds array is required.',
      'array.base':   'carIds must be an array of vehicle IDs.',
      'array.max':    `Cannot sync more than ${MAX_SYNC_IDS} vehicle IDs in a single request.`,
    }),
  priceAlertEnabled: Joi.boolean().default(true),
});

const toggleAlertSchema = Joi.object({
  priceAlertEnabled: Joi.boolean()
    .required()
    .messages({
      'any.required': 'priceAlertEnabled boolean is required.',
      'boolean.base': 'priceAlertEnabled must be a boolean.',
    }),
});

const carIdParamSchema = Joi.object({
  carId: Joi.string()
    .pattern(OBJECT_ID_PATTERN)
    .required()
    .messages({
      'string.pattern.base': 'carId must be a valid 24-character MongoDB ObjectId.',
      'any.required':        'carId parameter is required.',
    }),
});

const alertIdParamSchema = Joi.object({
  alertId: Joi.string()
    .pattern(OBJECT_ID_PATTERN)
    .required()
    .messages({
      'string.pattern.base': 'alertId must be a valid 24-character MongoDB ObjectId.',
      'any.required':        'alertId parameter is required.',
    }),
});

export {
  paginationQuerySchema,
  alertsQuerySchema,
  saveCarSchema,
  syncWishlistSchema,
  toggleAlertSchema,
  carIdParamSchema,
  alertIdParamSchema,
};

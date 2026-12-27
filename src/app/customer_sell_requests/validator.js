/**
 * @file customer_sell_requests/validator.js
 * @description Request shapes (Joi) of the customer and staff sell-request APIs. Business limits
 * such as opening hours or a complete checklist are checked by the domain rules.
 */

import Joi from 'joi';
import { sellRequestError, SellRequestStatus } from '../../helpers/sell_requests/domain/status.js';

const key = Joi.string().pattern(/^[A-Za-z0-9_-]{1,120}$/);
const positiveInteger = Joi.number().integer().positive().max(Number.MAX_SAFE_INTEGER);
const version = positiveInteger.required();
const text = Joi.string().allow('', null);

export const requestId = Joi.string().hex().length(64).required();
export const evidenceId = key.required();

export const submitInput = Joi.object({
  assessmentId: key.required(), requestRef: key.required(), contactPhone: Joi.string().max(30).required(),
  desiredPriceVnd: positiveInteger.allow(null),
}).required();
export const acceptInput = Joi.object({ version, quoteVersion: version, visitAt: Joi.string().max(40).required() }).required();
export const visitInput = Joi.object({ version, visitAt: Joi.string().max(40).required() }).required();
export const closeInput = Joi.object({ version, reason: text }).required();
export const versionInput = Joi.object({ version }).required();
export const assigneeInput = Joi.object({ version, assigneeId: Joi.string().hex().length(24).required() }).required();
export const reviewInput = Joi.object({
  version, note: text, checklist: Joi.array().required(),
  range: Joi.object({ minVnd: Joi.number().allow(null), maxVnd: Joi.number().allow(null) }).allow(null),
}).required();

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-008 */
const page = Joi.number().integer().min(1).max(100000).default(1);
const limit = Joi.number().integer().min(1).max(50).default(20);
export const listQuery = Joi.object({ page, limit });
export const staffListQuery = Joi.object({
  page, limit, status: Joi.string().valid(...Object.values(SellRequestStatus)), mine: Joi.boolean().default(false),
});

function check(schema, value, convert) {
  const result = schema.validate(value, { convert });
  if (result.error) throw sellRequestError('VALIDATION_ERROR');
  return result.value;
}

export const validate = (schema, value) => check(schema, value, false);
/** Query values always arrive as text. */
export const validateQuery = (schema, value) => check(schema, value, true);

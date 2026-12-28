/**
 * @file customer_valuations/validator.js
 * @description Request validation schemas (Joi) of the customer_valuations module.
 */

import Joi from 'joi';
import { CustomerPriceType } from '../../helpers/customer_cpo/domain/purchaseQuote.js';

export const key = Joi.string().pattern(/^[A-Za-z0-9_-]{1,120}$/).required();
export const templateKey = Joi.string().valid('GASOLINE', 'ELECTRIC').required();
/** Room for every question of the self-assessment form in one request. */
const MAX_ANSWERS = 120;
const revision = Joi.number().integer().positive().max(Number.MAX_SAFE_INTEGER).required();
const answer = Joi.alternatives().try(
  Joi.string().max(1000), Joi.number(), Joi.array().items(key).max(20),
).allow(null);
const answers = Joi.object().pattern(Joi.string().pattern(/^[A-Za-z0-9_-]{1,120}$/), answer)
  .max(MAX_ANSWERS).default({});
export const createInput = Joi.object({ templateKey, revision, answers }).required();
export const editInput = Joi.object({ revision, answers }).required();
export const submitInput = Joi.object({ revision }).required();
export const estimateInput = Joi.object({
  attemptId: key,
  answers,
  priceType: Joi.string().valid(...Object.values(CustomerPriceType)),
}).required();
export const historyQuery = Joi.object({
  limit: Joi.string().pattern(/^(?:[1-9]|[12]\d|30)$/).default('12'),
  cursor: Joi.string().pattern(/^[A-Za-z0-9_-]{1,240}$/),
});

export const requestError = (code, statusCode = 422) => Object.assign(new Error(code), { code, statusCode });

export function validate(schema, value) {
  const result = schema.validate(value, { convert: false, abortEarly: false });
  if (result.error) throw requestError('VALIDATION_ERROR');
  return result.value;
}

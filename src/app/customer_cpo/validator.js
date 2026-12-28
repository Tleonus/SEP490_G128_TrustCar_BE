import Joi from 'joi';
import { CustomerPriceType } from './domain/purchaseQuote.js';

const key = Joi.string().pattern(/^[A-Za-z0-9_-]{1,120}$/).required();
const templateKey = Joi.string().valid('GASOLINE', 'ELECTRIC').required();
const revision = Joi.number().integer().positive().max(Number.MAX_SAFE_INTEGER).required();
const answer = Joi.alternatives().try(
  Joi.string().max(1000), Joi.number(), Joi.array().items(key).max(20),
).allow(null);
const answers = Joi.object().pattern(Joi.string().pattern(/^[A-Za-z0-9_-]{1,120}$/), answer)
  .max(50).default({});
const createInput = Joi.object({ templateKey, revision, answers }).required();
const editInput = Joi.object({ revision, answers }).required();
const submitInput = Joi.object({ revision }).required();
const estimateInput = Joi.object({
  attemptId: key,
  answers,
  priceType: Joi.string().valid(...Object.values(CustomerPriceType)),
}).required();
const historyQuery = Joi.object({
  limit: Joi.string().pattern(/^(?:[1-9]|[12]\d|30)$/).default('12'),
  cursor: Joi.string().pattern(/^[A-Za-z0-9_-]{1,240}$/),
});

export { key, templateKey, createInput, editInput, submitInput, estimateInput, historyQuery };

/**
 * @file customer_purchase_requests/validator.js
 * @description Request shapes (Joi) of the customer and staff purchase APIs. Business limits such
 * as opening hours or the deposit range are checked by the domain rules.
 */

import Joi from 'joi';
import { PaymentProvider } from '../../constants/depositConstants.js';
import { PaymentPlan, purchaseError, PurchaseStatus } from '../../helpers/purchase_requests/domain/status.js';

const positiveInteger = Joi.number().integer().positive().max(Number.MAX_SAFE_INTEGER);
const version = positiveInteger.required();
const objectId = Joi.string().hex().length(24);
const text = Joi.string().allow('', null).max(2000);
const policyVersion = Joi.string().hex().length(64).required();

export const requestId = Joi.string().hex().length(64).required();
export const slipId = Joi.string().guid().required();

const purchase = {
  requestRef: Joi.string().pattern(/^[A-Za-z0-9_-]{8,120}$/).required(),
  carId: objectId.required(),
  contactPhone: Joi.string().max(30).required(),
  paymentPlan: Joi.string().valid(...Object.values(PaymentPlan)).required(),
  desiredPriceVnd: Joi.number().allow(null),
  note: text,
  scheduledAt: Joi.string().isoDate().max(40).allow(null),
};
export const submitInput = Joi.object(purchase).required();
export const createInput = Joi.object({ ...purchase, customerId: objectId.required() }).required();
export const versionInput = Joi.object({ version }).required();
export const cancelInput = Joi.object({ version, reason: text }).required();
export const assigneeInput = Joi.object({ version, assigneeId: objectId.required() }).required();
export const depositInput = Joi.object({
  version, policyVersion, amountVnd: positiveInteger.required(), paymentProvider: Joi.string().valid(...Object.values(PaymentProvider)).required(),
}).required();
/** Sent as form fields next to the file, so the version arrives as text. */
export const slipInput = Joi.object({ version, policyVersion }).required();

const page = Joi.number().integer().min(1).max(100000).default(1);
const limit = Joi.number().integer().min(1).max(50).default(20);
export const listQuery = Joi.object({ page, limit });
export const staffListQuery = Joi.object({
  page, limit, status: Joi.string().valid(...Object.values(PurchaseStatus)), mine: Joi.boolean().default(false),
});

function check(schema, value, convert) {
  const result = schema.validate(value, { convert, abortEarly: false });
  if (result.error) {
    throw purchaseError('VALIDATION_ERROR', result.error.details.map(({ path, message }) => ({ field: path.join('.'), message })));
  }
  return result.value;
}

export const validate = (schema, value) => check(schema, value, false);
/** Query values and form fields always arrive as text. */
export const validateQuery = (schema, value) => check(schema, value, true);

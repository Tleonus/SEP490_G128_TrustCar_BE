/**
 * @file customer_sell_requests/validator.js
 * @description Request shapes (Joi) of the customer and staff sell-request APIs. Business limits
 * such as opening hours or a complete checklist are checked by the domain rules.
 */

import Joi from 'joi';
import { sellRequestError, SellRequestStatus } from '../../helpers/sell_requests/domain/status.js';
import { PaymentMethod } from '../../helpers/sell_requests/domain/payment.js';
import { OFFER_CHOICES } from '../../helpers/sell_requests/domain/decision.js';

const key = Joi.string().pattern(/^[A-Za-z0-9_-]{1,120}$/);
const positiveInteger = Joi.number().integer().positive().max(Number.MAX_SAFE_INTEGER);
const version = positiveInteger.required();
const text = Joi.string().allow('', null);

/** The limits are checked by the domain, which names the field. */
const price = Joi.number().allow(null);

export const requestId = Joi.string().hex().length(64).required();
export const evidenceId = key.required();

export const submitInput = Joi.object({
  assessmentId: key.required(), requestRef: key.required(), contactPhone: Joi.string().max(30).required(), desiredPriceVnd: price,
}).required();
/** `restart` puts a copy already being edited back to what was sent. */
export const revisionInput = Joi.object({ version, restart: Joi.boolean().default(false) }).required();
export const editInput = Joi.object({
  version, assessmentId: key.required(), contactPhone: Joi.string().max(30).required(), desiredPriceVnd: price,
}).required();
export const reappraisalInput = Joi.object({ version, quoteVersion: version, reason: text, desiredPriceVnd: price }).required();
export const readInput = Joi.object({ until: Joi.string().isoDate().max(40).required() }).required();
export const acceptInput = Joi.object({ version, quoteVersion: version, visitAt: Joi.string().max(40).required() }).required();
export const visitInput = Joi.object({ version, visitAt: Joi.string().max(40).required() }).required();
export const closeInput = Joi.object({ version, reason: text }).required();
export const versionInput = Joi.object({ version }).required();
export const assigneeInput = Joi.object({ version, assigneeId: Joi.string().hex().length(24).required() }).required();
export const reviewInput = Joi.object({
  version, note: text, checklist: Joi.array().required(), priceVnd: price,
}).required();

export const decisionInput = Joi.object({
  version, offerVersion: version, choice: Joi.string().valid(...OFFER_CHOICES).required(), reason: text,
}).required();
export const arrivalInput = Joi.object({ version, arrived: Joi.boolean().required() }).required();
const result = {
  version, mileage: Joi.number().allow(null), priceVnd: Joi.number().allow(null), note: text, items: Joi.array().required(),
};
export const offerInput = Joi.object(result).required();
export const inspectionInput = Joi.object({ ...result, conclusion: text }).required();
/** Sent as form fields next to the file, so the version arrives as text. */
export const photoInput = Joi.object({ version, itemId: Joi.string().max(120).required() }).required();

const day = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/);
export const delayInput = Joi.object({
  version, reason: text, resultDate: day.required(), carStays: Joi.boolean().required(),
}).required();
/** The terms themselves are checked by the domain, which names each wrong field. */
export const contractInput = Joi.object({ version, terms: Joi.object().unknown(true).required() }).required();
/** Likewise; the domain names each wrong field. */
export const handoverInput = Joi.object({ version, content: Joi.object().unknown(true).required() }).required();
export const signatureInput = Joi.object({ version, contractVersion: version, signedOn: day.required() }).required();
export const paymentInput = Joi.object({
  version, amountVnd: positiveInteger.required(), method: Joi.string().valid(...Object.values(PaymentMethod)).required(),
  receivedOn: day.required(), reference: text,
}).required();

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-008
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-045
 */
const page = Joi.number().integer().min(1).max(100000).default(1);
const limit = Joi.number().integer().min(1).max(50).default(20);
export const listQuery = Joi.object({ page, limit });
export const staffListQuery = Joi.object({
  page, limit, status: Joi.string().valid(...Object.values(SellRequestStatus)), mine: Joi.boolean().default(false),
  contractMine: Joi.boolean().default(false), handoverMine: Joi.boolean().default(false), visitDate: day,
});

function check(schema, value, convert) {
  const result = schema.validate(value, { convert });
  if (result.error) throw sellRequestError('VALIDATION_ERROR');
  return result.value;
}

export const validate = (schema, value) => check(schema, value, false);
/** Query values and form fields always arrive as text. */
export const validateQuery = (schema, value) => check(schema, value, true);

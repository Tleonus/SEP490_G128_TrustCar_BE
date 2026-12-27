/**
 * @file customer_purchases/validator.js
 * @description Validates and normalises a purchase-proposal request.
 */

import Joi from 'joi';

const id = Joi.string().pattern(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/);
const vehicleText = max => Joi.string().max(max).pattern(/\S/);
const wholeVnd = Joi.number().integer().min(0).max(Number.MAX_SAFE_INTEGER);

export function validate(body) {
  const schema = Joi.object({
    requestId: id.required(),
    vehicle: Joi.object({
      make: vehicleText(60).required(),
      model: vehicleText(100).required(),
      variant: vehicleText(100).allow(null),
      year: Joi.number().integer().min(1900).max(new Date().getUTCFullYear() + 1).required(),
      mileage: wholeVnd.required(),
    }).required(),
    outsideCosts: Joi.array().items(Joi.object({
      code: Joi.string().pattern(/^[A-Za-z0-9_-]{1,120}$/).required(),
      amountVnd: wholeVnd.required(),
      evidenceRef: id.required(),
    })).max(20).allow(null),
    customerDesiredPriceVnd: wholeVnd.min(1).allow(null),
  }).required();
  const result = schema.validate(body, { convert: false });
  if (result.error) throw Object.assign(new Error('Invalid purchase proposal request.'), { code: 'VALIDATION_ERROR' });

  const { requestId, vehicle, outsideCosts, customerDesiredPriceVnd } = result.value;
  const { make, model, variant, year, mileage } = vehicle;
  return {
    requestId,
    vehicle: { make: make.trim(), model: model.trim(), ...(variant == null ? {} : { variant: variant.trim() }), year, mileage },
    outsideCosts: outsideCosts?.map(({ code, amountVnd, evidenceRef }) => ({ code, amountVnd, evidenceRef })),
    customerDesiredPriceVnd: customerDesiredPriceVnd ?? null,
  };
}

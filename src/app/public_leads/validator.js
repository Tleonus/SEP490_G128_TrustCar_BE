/**
 * @file public_leads/validator.js
 * @description Request validation schemas (Joi) of the public_leads module.
 */

import Joi from 'joi';
import { joiPhone } from '../../utils/validators.js';

export const submitEnquirySchema = Joi.object({
  full_name:       Joi.string().trim().min(2).max(150),
  fullName:        Joi.string().trim().min(2).max(150),
  phone_number:    joiPhone().required().messages({ 'any.required': 'Vui lòng nhập số điện thoại.' }),
  email:           Joi.string().trim().lowercase().email({ tlds: false }).max(254).allow('', null),
  request_content: Joi.string().trim().max(2000).allow('', null),
  message:         Joi.string().trim().max(2000).allow('', null),
  vehicleCode:     Joi.string().trim().max(64).allow('', null),
  page_path:       Joi.string().trim().max(300).allow('', null),
})
  // Reject unknown keys instead of letting the middleware silently strip them:
  // a typo'd `phone_numer` must fail loudly, not reach the service as undefined.
  .unknown(false)
  // At least one of each pair. Note that `.or(a, b)` means "if either is present,
  // both are required" — not "one of them" — so this has to be a custom rule.
  .custom((value, helpers) => {
    const hasName = Boolean(value.full_name || value.fullName);
    const hasBody = Boolean(value.request_content || value.message);
    if (hasName && hasBody) return value;
    return helpers.message('Vui lòng nhập {{#label}}.', {
      label: !hasName && !hasBody ? 'họ tên và nội dung yêu cầu' : (hasName ? 'nội dung yêu cầu' : 'họ tên'),
    });
  })
  .messages({
    'string.min':   '{{#label}} phải có ít nhất {{#limit}} ký tự.',
    'string.max':   '{{#label}} không được vượt quá {{#limit}} ký tự.',
    'string.email': 'Email không hợp lệ.',
    'object.unknown': 'Trường {{#label}} không hợp lệ.',
  });

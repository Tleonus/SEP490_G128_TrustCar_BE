/**
 * @file facebook_publish/validator.js
 * @description Request validation schemas (Joi) of the facebook_publish module.
 */

import Joi from 'joi';

/** KAN-91: caption do Admin chọn từ 3 phương án; ảnh có thể gửi nhiều (tối đa 10). */
export const facebookPublishSchema = Joi.object({
  carId: Joi.string().trim().max(64).required(),
  caption: Joi.string().trim().min(1).max(5000).required(),
  imageUrl: Joi.string().trim().uri({ scheme: ['http', 'https'] }).max(2048).allow(null, ''),
  imageUrls: Joi.array().items(
    Joi.string().trim().uri({ scheme: ['http', 'https'] }).max(2048)
  ).max(10).allow(null),
});

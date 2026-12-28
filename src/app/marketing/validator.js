import Joi from 'joi';
import { Tones, Platforms, Lengths } from './caption.service.js';

const captionSchema = Joi.object({
  carId: Joi.string().trim().max(64).required(),
  tone: Joi.string().valid(...Object.values(Tones)).default(Tones.PROFESSIONAL),
  platform: Joi.string().valid(...Object.values(Platforms)).default(Platforms.FACEBOOK),
  length: Joi.string().valid(...Object.values(Lengths)).default(Lengths.MEDIUM),
});

/** KAN-91: caption do Admin chọn từ 3 phương án; ảnh có thể gửi nhiều (tối đa 10). */
const facebookPublishSchema = Joi.object({
  carId: Joi.string().trim().max(64).required(),
  caption: Joi.string().trim().min(1).max(5000).required(),
  imageUrl: Joi.string().trim().uri({ scheme: ['http', 'https'] }).max(2048).allow(null, ''),
  imageUrls: Joi.array().items(
    Joi.string().trim().uri({ scheme: ['http', 'https'] }).max(2048)
  ).max(10).allow(null),
});

export {
  captionSchema,
  facebookPublishSchema,
};

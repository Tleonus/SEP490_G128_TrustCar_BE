/**
 * @file marketing_captions/validator.js
 * @description Request validation schemas (Joi) of the marketing_captions module.
 */

import Joi from 'joi';
import { Tones, Platforms, Lengths } from './service.js';

export const captionSchema = Joi.object({
  carId: Joi.string().trim().max(64).required(),
  tone: Joi.string().valid(...Object.values(Tones)).default(Tones.PROFESSIONAL),
  platform: Joi.string().valid(...Object.values(Platforms)).default(Platforms.FACEBOOK),
  length: Joi.string().valid(...Object.values(Lengths)).default(Lengths.MEDIUM),
});

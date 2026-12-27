/**
 * @file live_chat/validator.js
 * @description Request validation schemas (Joi) of the live_chat module.
 */

import Joi from 'joi';

export const startConversationSchema = Joi.object({
  conversationCode: Joi.string().trim().max(120).allow('', null).optional(),
  customerName: Joi.string().trim().max(150).allow('', null).optional(),
  customerPhone: Joi.string().trim().max(30).allow('', null).optional(),
  vehicleCode: Joi.string().trim().max(64).allow('', null).optional(),
  initialMessage: Joi.string().trim().max(2000).allow('', null).optional(),
}).options({ allowUnknown: false });

export const sendMessageSchema = Joi.object({
  content: Joi.string().trim().min(1).max(2000).required().messages({
    'string.empty': 'Nội dung tin nhắn không được để trống.',
    'any.required': 'Vui lòng nhập nội dung tin nhắn.',
  }),
}).options({ allowUnknown: false });

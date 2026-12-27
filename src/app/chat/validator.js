/**
 * @file chat/validator.js
 * @description Request validation schemas (Joi) of the chat module.
 */

import Joi from 'joi';

// KAN-75: strictly disallow `system` role in client-supplied conversation history.
const historyItemSchema = Joi.object({
  role: Joi.string().valid('user', 'assistant').required().messages({
    'any.only': 'history role must be either "user" or "assistant".',
  }),
  content: Joi.string().trim().max(2000).allow('').required(),
}).options({ allowUnknown: false });

export const sendChatMessageSchema = Joi.object({
  message: Joi.string().trim().min(1).max(1000).required().messages({
    'string.empty': 'message cannot be empty.',
    'any.required': 'message is required.',
  }),
  sessionId: Joi.string().trim().max(120).allow('', null).optional(),
  history: Joi.array().items(historyItemSchema).max(20).default([]),
  customerName: Joi.string().trim().max(150).allow('', null).optional(),
  customerPhone: Joi.string().trim().max(30).allow('', null).optional(),
}).options({ allowUnknown: false });

/**
 * @file liveChatPublicRoutes.js
 * @description Public Customer <-> Showroom live consultation chat routes (/api/v1/public/live-chat).
 */

import { Router } from 'express';
import Joi from 'joi';
import * as liveChatController from '../controllers/liveChatController.js';
import { optionalAuth } from '../middlewares/authMiddleware.js';
import { validate } from '../middlewares/validateMiddleware.js';
import { createPublicChatLimiter } from '../middlewares/rateLimiters.js';

const router = Router();
const liveChatLimiter = createPublicChatLimiter();

const startConversationSchema = Joi.object({
  conversationCode: Joi.string().trim().max(120).allow('', null).optional(),
  customerName: Joi.string().trim().max(150).allow('', null).optional(),
  customerPhone: Joi.string().trim().max(30).allow('', null).optional(),
  vehicleCode: Joi.string().trim().max(64).allow('', null).optional(),
  initialMessage: Joi.string().trim().max(2000).allow('', null).optional(),
}).options({ allowUnknown: false });

const sendMessageSchema = Joi.object({
  content: Joi.string().trim().min(1).max(2000).required().messages({
    'string.empty': 'Nội dung tin nhắn không được để trống.',
    'any.required': 'Vui lòng nhập nội dung tin nhắn.',
  }),
}).options({ allowUnknown: false });

router.post(
  '/conversations',
  liveChatLimiter,
  optionalAuth,
  validate(startConversationSchema),
  liveChatController.startOrResumeConversation,
);

router.get('/my-conversations', optionalAuth, liveChatController.listMyConversations);

router.get('/conversations/:code', liveChatController.getPublicConversation);

router.post(
  '/conversations/:code/messages',
  liveChatLimiter,
  validate(sendMessageSchema),
  liveChatController.sendCustomerMessage,
);

router.post('/conversations/:code/read', liveChatController.markCustomerRead);

export default router;

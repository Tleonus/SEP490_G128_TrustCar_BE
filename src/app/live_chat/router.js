/**
 * @file live_chat/router.js
 * @description Public Customer <-> Showroom live consultation chat routes (/api/v1/public/live-chat).
 */

import { Router } from 'express';
import * as liveChatController from './controller.js';
import { optionalAuth } from '../../middlewares/authMiddleware.js';
import { validate } from '../../middlewares/validateMiddleware.js';
import { createPublicChatLimiter } from '../../middlewares/rateLimiters.js';
import {
  startConversationSchema,
  sendMessageSchema,
} from './validator.js';

const router = Router();
const liveChatLimiter = createPublicChatLimiter();

router.post(
  '/conversations',
  liveChatLimiter,
  optionalAuth,
  validate(startConversationSchema),
  liveChatController.startOrResumeConversation,
);

router.get('/conversations/:code', liveChatController.getPublicConversation);

router.post(
  '/conversations/:code/messages',
  liveChatLimiter,
  validate(sendMessageSchema),
  liveChatController.sendCustomerMessage,
);

router.post('/conversations/:code/read', liveChatController.markCustomerRead);

export default router;

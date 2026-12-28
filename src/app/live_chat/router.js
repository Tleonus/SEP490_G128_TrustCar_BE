/**
 * @file src/app/live_chat/router.js
 * @description Public Customer <-> Showroom live consultation chat routes (/api/v1/public/live-chat).
 */

import { startConversationSchema, sendMessageSchema } from './validator.js';
import { Router } from 'express';
import * as liveChatController from './controller.js';
import { verifyTokenAllowIncomplete } from '../../middlewares/authMiddleware.js';
import { validate } from '../../middlewares/validateMiddleware.js';
import { createPublicChatLimiter } from '../../middlewares/rateLimiters.js';

const router = Router();
const liveChatLimiter = createPublicChatLimiter();

// All customer live consultation chat endpoints require an authenticated user
// so conversations are strictly isolated per account and never leak after logout.
router.use(verifyTokenAllowIncomplete);

router.post(
  '/conversations',
  liveChatLimiter,
  validate(startConversationSchema),
  liveChatController.startOrResumeConversation,
);

router.get('/my-conversations', liveChatController.listMyConversations);

router.get('/conversations/:code', liveChatController.getPublicConversation);

router.post(
  '/conversations/:code/messages',
  liveChatLimiter,
  validate(sendMessageSchema),
  liveChatController.sendCustomerMessage,
);

router.post('/conversations/:code/read', liveChatController.markCustomerRead);

export default router;

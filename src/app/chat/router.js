/**
 * @file src/app/chat/router.js
 * @description Public AI Assistant Chatbot routes (/api/v1/public/chat).
 * Hardened for KAN-75: rejects `system` role in history, strips unknown keys,
 * and applies dedicated chat rate limiting.
 */

import { sendChatMessageSchema } from './validator.js';
import { Router } from 'express';
import * as chatController from './controller.js';
import { validate } from '../../middlewares/validateMiddleware.js';
import { createPublicChatLimiter } from '../../middlewares/rateLimiters.js';

const router = Router();
const publicChatLimiter = createPublicChatLimiter();

/**
 * @route   POST /api/v1/public/chat
 * @access  Public
 * @desc    Processes a customer message with Prompt Injection Guard & Query Whitelist,
 *          and returns grounded AI reply, vehicle cards, actions, and follow-ups.
 */
router.post('/', publicChatLimiter, validate(sendChatMessageSchema), chatController.sendMessage);

export default router;

export { sendChatMessageSchema };

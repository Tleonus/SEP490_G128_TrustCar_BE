/**
 * @file manage_chat/router.js
 * @description Staff-facing live consultation chat inbox routes (/api/v1/manage/chat).
 * Accessible by MANAGER and SALES_STAFF.
 */

import { Router } from 'express';
import * as liveChatController from '../live_chat/controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { validate, validateQuery } from '../../middlewares/validateMiddleware.js';
import { Roles } from '../../constants/appConstants.js';
import {
  listQuerySchema,
  replySchema,
  updateStatusSchema,
} from './validator.js';

const router = Router();

router.use(verifyToken, requireRole(Roles.MANAGER, Roles.SALES_STAFF));

router.get('/conversations', validateQuery(listQuerySchema), liveChatController.listStaffConversations);
router.get('/conversations/:id', liveChatController.getStaffConversationDetail);
router.post('/conversations/:id/messages', validate(replySchema), liveChatController.sendStaffReply);
router.patch('/conversations/:id/status', validate(updateStatusSchema), liveChatController.updateStaffConversation);

export default router;

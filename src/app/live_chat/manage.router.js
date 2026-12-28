/**
 * @file src/app/live_chat/manage.router.js
 * @description Staff-facing live consultation chat inbox routes (/api/v1/manage/chat).
 * Accessible by ADMIN and SALES_STAFF.
 */

import { listQuerySchema, replySchema, updateStatusSchema } from './manage.validator.js';
import { Router } from 'express';
import * as liveChatController from './controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { validate, validateQuery } from '../../middlewares/validateMiddleware.js';
import { Roles } from '../../constants/appConstants.js';

const router = Router();

router.use(verifyToken, requireRole(Roles.ADMIN, Roles.SALES_STAFF));

router.get('/conversations', validateQuery(listQuerySchema), liveChatController.listStaffConversations);
router.get('/conversations/:id', liveChatController.getStaffConversationDetail);
router.post('/conversations/:id/messages', validate(replySchema), liveChatController.sendStaffReply);
router.patch('/conversations/:id/status', validate(updateStatusSchema), liveChatController.updateStaffConversation);

export default router;

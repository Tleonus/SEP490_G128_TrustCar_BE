/**
 * @file manageChatRoutes.js
 * @description Staff-facing live consultation chat inbox routes (/api/v1/manage/chat).
 * Accessible by ADMIN and SALES_STAFF.
 */

import { Router } from 'express';
import Joi from 'joi';
import * as liveChatController from '../controllers/liveChatController.js';
import { verifyToken } from '../middlewares/authMiddleware.js';
import { requireRole } from '../middlewares/roleMiddleware.js';
import { validate, validateQuery } from '../middlewares/validateMiddleware.js';
import { Roles, PAGINATION } from '../constants/appConstants.js';
import { ConversationStatus } from '../models/extendedEnums.js';

const router = Router();

router.use(verifyToken, requireRole(Roles.ADMIN, Roles.SALES_STAFF));

const listQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: Joi.number().integer().min(1).max(100).default(30),
  status: Joi.string().valid('ALL', ...Object.values(ConversationStatus)).default('ALL'),
  channel: Joi.string().valid('LIVE', 'AI', 'ALL').default('LIVE'),
  search: Joi.string().trim().max(120).allow('').optional(),
});

const replySchema = Joi.object({
  content: Joi.string().trim().min(1).max(2000).required().messages({
    'string.empty': 'Nội dung phản hồi không được để trống.',
    'any.required': 'Vui lòng nhập nội dung phản hồi.',
  }),
}).options({ allowUnknown: false });

const updateStatusSchema = Joi.object({
  status: Joi.string().valid(...Object.values(ConversationStatus)).optional(),
  assignToMe: Joi.boolean().optional(),
}).options({ allowUnknown: false });

router.get('/conversations', validateQuery(listQuerySchema), liveChatController.listStaffConversations);
router.get('/conversations/:id', liveChatController.getStaffConversationDetail);
router.post('/conversations/:id/messages', validate(replySchema), liveChatController.sendStaffReply);
router.patch('/conversations/:id/status', validate(updateStatusSchema), liveChatController.updateStaffConversation);

export default router;

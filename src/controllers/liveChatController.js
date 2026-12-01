/**
 * @file liveChatController.js
 * @description Controller for real-time Customer <-> Showroom Staff consultation chat.
 */

import * as liveChatService from '../services/liveChatService.js';
import { sendSuccess, sendPaginated } from '../utils/apiResponse.js';

export const startOrResumeConversation = async (req, res, next) => {
  try {
    const result = await liveChatService.startOrResumeLiveConversation(req.body, {
      user: req.user || null,
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
    });
    return sendSuccess(res, 200, 'Live chat conversation ready.', result);
  } catch (error) {
    return next(error);
  }
};

export const listMyConversations = async (req, res, next) => {
  try {
    const result = await liveChatService.listCustomerConversations(req.user || null, {
      conversationCode: req.query.conversationCode || null,
    });
    return sendSuccess(res, 200, 'Customer conversations retrieved successfully.', result);
  } catch (error) {
    return next(error);
  }
};

export const getPublicConversation = async (req, res, next) => {
  try {
    const result = await liveChatService.getPublicLiveConversation(req.params.code);
    return sendSuccess(res, 200, 'Conversation retrieved successfully.', result);
  } catch (error) {
    return next(error);
  }
};

export const sendCustomerMessage = async (req, res, next) => {
  try {
    const result = await liveChatService.sendCustomerLiveMessage(req.params.code, {
      content: req.body.content,
    });
    return sendSuccess(res, 201, 'Message sent successfully.', result);
  } catch (error) {
    return next(error);
  }
};

export const markCustomerRead = async (req, res, next) => {
  try {
    const conversation = await liveChatService.markCustomerLiveRead(req.params.code);
    return sendSuccess(res, 200, 'Conversation marked as read.', { conversation });
  } catch (error) {
    return next(error);
  }
};

export const listStaffConversations = async (req, res, next) => {
  try {
    const { items, pagination, totalUnread } = await liveChatService.listStaffConversations(req.query);
    return sendPaginated(res, 'Conversations retrieved successfully.', items, {
      ...pagination,
      totalUnread,
    });
  } catch (error) {
    return next(error);
  }
};

export const getStaffConversationDetail = async (req, res, next) => {
  try {
    const result = await liveChatService.getStaffConversationDetail(req.params.id);
    return sendSuccess(res, 200, 'Conversation detail retrieved successfully.', result);
  } catch (error) {
    return next(error);
  }
};

export const sendStaffReply = async (req, res, next) => {
  try {
    const result = await liveChatService.sendStaffReply(req.params.id, {
      content: req.body.content,
      staffUser: req.user,
    });
    return sendSuccess(res, 201, 'Reply sent successfully.', result);
  } catch (error) {
    return next(error);
  }
};

export const updateStaffConversation = async (req, res, next) => {
  try {
    const conversation = await liveChatService.updateStaffConversation(req.params.id, {
      status: req.body.status,
      assignToMe: req.body.assignToMe,
      staffUser: req.user,
    });
    return sendSuccess(res, 200, 'Conversation updated successfully.', { conversation });
  } catch (error) {
    return next(error);
  }
};

export default {
  startOrResumeConversation,
  listMyConversations,
  getPublicConversation,
  sendCustomerMessage,
  markCustomerRead,
  listStaffConversations,
  getStaffConversationDetail,
  sendStaffReply,
  updateStaffConversation,
};

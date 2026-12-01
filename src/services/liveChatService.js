/**
 * @file liveChatService.js
 * @description Real-time Customer <-> Showroom Staff consultation chat service.
 * Persists all conversations and messages in MongoDB (`ChatConversation`, `ChatMessage`)
 * and broadcasts updates in real time via Socket.IO (`chatSocket.js`).
 */

import crypto from 'crypto';
import mongoose from 'mongoose';
import ChatConversation from '../models/chat-conversation.model.js';
import ChatMessage from '../models/chat-message.model.js';
import Customer from '../models/Customer.js';
import { ConversationStatus, SenderType } from '../models/extendedEnums.js';
import { AppError, buildPaginationMeta } from '../utils/apiResponse.js';
import { normalizePhone, isValidVietnamesePhone } from '../utils/validators.js';
import { createPublicEnquiry } from './leadService.js';
import { emitLiveChatMessage, emitConversationUpdated } from '../realtime/chatSocket.js';

const generateConversationCode = () => {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `LIVE-${Date.now().toString(36).toUpperCase()}-${rand}`;
};

const toPreview = (text = '') => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > 140 ? `${clean.slice(0, 137)}...` : clean;
};

export const serializeMessage = (doc, fallbackSenderName = null) => {
  if (!doc) return null;
  const senderUser = doc.senderUserId && typeof doc.senderUserId === 'object'
    ? doc.senderUserId
    : null;

  return {
    id: doc._id?.toString?.() || String(doc._id),
    conversationId: doc.conversationId?.toString?.() || String(doc.conversationId),
    senderType: doc.senderType,
    senderUserId: senderUser?._id?.toString?.() || doc.senderUserId?.toString?.() || null,
    senderName:
      senderUser?.fullName ||
      fallbackSenderName ||
      (doc.senderType === SenderType.STAFF
        ? 'Tư vấn viên TrustCar'
        : doc.senderType === SenderType.AI
          ? 'Trợ lý AI TrustCar'
          : doc.senderType === SenderType.SYSTEM
            ? 'Hệ thống'
            : 'Khách hàng'),
    content: doc.content,
    sentAt: doc.sentAt || doc.createdAt || new Date(),
  };
};

export const serializeConversation = (doc) => {
  if (!doc) return null;
  const assigned = doc.assignedUserId && typeof doc.assignedUserId === 'object'
    ? {
        id: doc.assignedUserId._id?.toString?.() || String(doc.assignedUserId._id),
        fullName: doc.assignedUserId.fullName || 'Nhân viên',
        email: doc.assignedUserId.email || null,
        roleName: doc.assignedUserId.roleName || null,
      }
    : null;

  return {
    id: doc._id?.toString?.() || String(doc._id),
    conversationCode: doc.conversationCode,
    channel: doc.channel || 'LIVE',
    status: doc.status || ConversationStatus.OPEN,
    contactName: doc.contactName || 'Khách vãng lai',
    contactPhone: doc.contactPhone || null,
    vehicleCode: doc.vehicleCode || null,
    leadId: doc.leadId?.toString?.() || null,
    userId: doc.userId?.toString?.() || null,
    customerId: doc.customerId?.toString?.() || null,
    assignedUser: assigned,
    assignedUserId: assigned?.id || doc.assignedUserId?.toString?.() || null,
    startedAt: doc.startedAt || doc.createdAt,
    lastMessageAt: doc.lastMessageAt || doc.updatedAt || doc.startedAt || doc.createdAt,
    lastMessagePreview: doc.lastMessagePreview || null,
    lastMessageSender: doc.lastMessageSender || null,
    unreadByStaff: Number(doc.unreadByStaff || 0),
    unreadByCustomer: Number(doc.unreadByCustomer || 0),
  };
};

const findConversationByIdOrCode = async (idOrCode) => {
  const key = String(idOrCode || '').trim();
  if (!key) return null;

  const filter = mongoose.isValidObjectId(key)
    ? { $or: [{ _id: key }, { conversationCode: key }] }
    : { conversationCode: key };

  return ChatConversation.findOne(filter)
    .populate('assignedUserId', 'fullName email roleName')
    .lean();
};

const loadMessagesForConversation = async (conversationObjectId) => {
  const rows = await ChatMessage.find({ conversationId: conversationObjectId })
    .sort({ sentAt: 1, _id: 1 })
    .populate('senderUserId', 'fullName email roleName')
    .lean();
  return rows.map((row) => serializeMessage(row));
};

/**
 * Starts a new live consultation conversation or resumes an existing one by conversationCode.
 */
export const startOrResumeLiveConversation = async (payload = {}, context = {}) => {
  const existingCode = String(payload.conversationCode || '').trim();
  const rawName = String(payload.customerName || context.user?.fullName || '').trim();
  const rawPhone = String(payload.customerPhone || context.user?.phone || '').trim();
  const vehicleCode = payload.vehicleCode ? String(payload.vehicleCode).trim() : null;
  const initialMessage = payload.initialMessage ? String(payload.initialMessage).trim() : '';

  let normalizedPhone = null;
  if (rawPhone) {
    normalizedPhone = normalizePhone(rawPhone);
    if (!isValidVietnamesePhone(normalizedPhone)) {
      throw new AppError(
        'Số điện thoại không hợp lệ (ví dụ: 0912345678).',
        422,
        'VALIDATION_ERROR',
        [{ field: 'customerPhone', message: 'Số điện thoại không hợp lệ.' }],
      );
    }
  }

  const userId = context.user?._id || context.user?.id || null;

  let conversation = null;
  if (existingCode) {
    conversation = await findConversationByIdOrCode(existingCode);
  }

  if (conversation) {
    assertCustomerConversationAccess(conversation, context.user);
    const patch = {};
    if (userId && !conversation.userId) patch.userId = userId;
    if (rawName && !conversation.contactName) patch.contactName = rawName;
    if (normalizedPhone && !conversation.contactPhone) patch.contactPhone = normalizedPhone;
    if (vehicleCode && !conversation.vehicleCode) patch.vehicleCode = vehicleCode;
    if (conversation.channel !== 'LIVE') patch.channel = 'LIVE';

    if (Object.keys(patch).length > 0) {
      conversation = await ChatConversation.findByIdAndUpdate(
        conversation._id,
        { $set: patch },
        { new: true },
      )
        .populate('assignedUserId', 'fullName email roleName')
        .lean();
    }

    if (initialMessage) {
      const sent = await sendCustomerLiveMessage(conversation.conversationCode, {
        content: initialMessage,
        user: context.user,
      });
      const messages = await loadMessagesForConversation(conversation._id);
      return { conversation: sent.conversation, messages };
    }

    const messages = await loadMessagesForConversation(conversation._id);
    return { conversation: serializeConversation(conversation), messages };
  }

  if (!rawName) {
    throw new AppError(
      'Vui lòng nhập họ tên để bắt đầu trò chuyện với tư vấn viên.',
      422,
      'VALIDATION_ERROR',
      [{ field: 'customerName', message: 'Vui lòng nhập họ tên.' }],
    );
  }

  // Resolve Customer document if phone matches an existing customer
  let customerId = null;
  if (normalizedPhone) {
    const existingCustomer = await Customer.findOne({ phone: normalizedPhone, isActive: true })
      .select('_id')
      .lean();
    if (existingCustomer) {
      customerId = existingCustomer._id;
    }
  }

  // Optionally record a Lead in CRM if phone is provided (non-blocking)
  let leadId = null;
  if (normalizedPhone) {
    try {
      const enquiry = await createPublicEnquiry(
        {
          fullName: rawName,
          phone: normalizedPhone,
          message: initialMessage || `Khách hàng mở phiên chat tư vấn trực tuyến${vehicleCode ? ` về xe ${vehicleCode}` : ''}.`,
          vehicleCode: vehicleCode || null,
          pagePath: '/live-chat',
        },
        {
          ipAddress: context.ipAddress || null,
          userAgent: context.userAgent || null,
          skipLiveChatSync: true,
        },
      );
      if (enquiry?.leadId) leadId = enquiry.leadId;
    } catch {
      // Non-fatal: live chat should still start even if car code is not found or lead fails
    }
  }

  const now = new Date();
  const conversationCode = generateConversationCode();
  const created = await ChatConversation.create({
    conversationCode,
    channel: 'LIVE',
    userId,
    customerId,
    leadId,
    contactName: rawName,
    contactPhone: normalizedPhone,
    vehicleCode,
    startedAt: now,
    lastMessageAt: now,
    lastMessagePreview: initialMessage
      ? toPreview(initialMessage)
      : 'Khách hàng vừa mở cuộc trò chuyện tư vấn',
    lastMessageSender: initialMessage ? SenderType.CUSTOMER : SenderType.SYSTEM,
    unreadByStaff: 1,
    unreadByCustomer: 0,
    status: ConversationStatus.OPEN,
  });

  const savedMessages = [];
  const welcomeMsg = await ChatMessage.create({
    conversationId: created._id,
    senderType: SenderType.SYSTEM,
    content: `Xin chào ${rawName}! Yêu cầu kết nối tư vấn viên TrustCar đã được gửi. Nhân viên của chúng tôi sẽ phản hồi ngay trong khung chat này.`,
    sentAt: now,
  });
  savedMessages.push(serializeMessage(welcomeMsg));

  if (initialMessage) {
    const firstMsg = await ChatMessage.create({
      conversationId: created._id,
      senderType: SenderType.CUSTOMER,
      content: initialMessage,
      sentAt: new Date(now.getTime() + 10),
    });
    savedMessages.push(serializeMessage(firstMsg, rawName));
  }

  const serializedConv = serializeConversation(created.toObject());
  emitConversationUpdated(serializedConv);

  return {
    conversation: serializedConv,
    messages: savedMessages,
  };
};

const STAFF_ROLE_SET = new Set(['ADMIN', 'SALES_STAFF']);

const isStaffUser = (user) => {
  if (!user) return false;
  const roles = Array.isArray(user.roleNames) && user.roleNames.length > 0
    ? user.roleNames
    : (user.roleName ? [user.roleName] : []);
  return roles.some((r) => STAFF_ROLE_SET.has(r));
};

const assertCustomerConversationAccess = (conv, user) => {
  if (!user) {
    throw new AppError('Vui lòng đăng nhập để sử dụng tính năng chat tư vấn.', 401, 'UNAUTHORIZED');
  }
  if (isStaffUser(user)) return;

  const uid = (user._id || user.id || '').toString();
  const convUid = conv.userId ? conv.userId.toString() : null;
  if (convUid && uid && convUid === uid) return;

  const userPhone = user.phone ? normalizePhone(user.phone) : null;
  const convPhone = conv.contactPhone ? normalizePhone(conv.contactPhone) : null;
  if (!convUid && userPhone && convPhone && userPhone === convPhone) return;

  throw new AppError('Bạn không có quyền truy cập cuộc trò chuyện này.', 403, 'FORBIDDEN');
};

/**
 * Fetches a live conversation and its full message history for the signed-in customer.
 */
export const getPublicLiveConversation = async (conversationCode, user = null) => {
  const conv = await findConversationByIdOrCode(conversationCode);
  if (!conv) {
    throw new AppError('Không tìm thấy cuộc trò chuyện.', 404, 'CONVERSATION_NOT_FOUND');
  }
  assertCustomerConversationAccess(conv, user);
  const messages = await loadMessagesForConversation(conv._id);
  return {
    conversation: serializeConversation(conv),
    messages,
  };
};

/**
 * Customer sends a new message in their live conversation.
 */
export const sendCustomerLiveMessage = async (conversationCode, { content, user = null }) => {
  const text = String(content || '').trim();
  if (!text) {
    throw new AppError('Nội dung tin nhắn không được để trống.', 422, 'VALIDATION_ERROR');
  }

  const existing = await findConversationByIdOrCode(conversationCode);
  if (!existing) {
    throw new AppError('Không tìm thấy cuộc trò chuyện.', 404, 'CONVERSATION_NOT_FOUND');
  }
  assertCustomerConversationAccess(existing, user);

  const now = new Date();
  const createdMsg = await ChatMessage.create({
    conversationId: existing._id,
    senderType: SenderType.CUSTOMER,
    content: text,
    sentAt: now,
  });

  const updatedConv = await ChatConversation.findByIdAndUpdate(
    existing._id,
    {
      $set: {
        channel: 'LIVE',
        status: ConversationStatus.OPEN,
        lastMessageAt: now,
        lastMessagePreview: toPreview(text),
        lastMessageSender: SenderType.CUSTOMER,
      },
      $inc: { unreadByStaff: 1 },
    },
    { new: true },
  )
    .populate('assignedUserId', 'fullName email roleName')
    .lean();

  const serializedConv = serializeConversation(updatedConv);
  const serializedMsg = serializeMessage(createdMsg.toObject(), serializedConv.contactName);

  emitLiveChatMessage({
    conversationCode: serializedConv.conversationCode,
    message: serializedMsg,
    conversation: serializedConv,
  });

  return {
    conversation: serializedConv,
    message: serializedMsg,
  };
};

/**
 * Marks all staff replies as read on the customer side.
 */
export const markCustomerLiveRead = async (conversationCode, user = null) => {
  const existing = await findConversationByIdOrCode(conversationCode);
  if (!existing) {
    throw new AppError('Không tìm thấy cuộc trò chuyện.', 404, 'CONVERSATION_NOT_FOUND');
  }
  assertCustomerConversationAccess(existing, user);

  const updated = await ChatConversation.findByIdAndUpdate(
    existing._id,
    { $set: { unreadByCustomer: 0 } },
    { new: true },
  )
    .populate('assignedUserId', 'fullName email roleName')
    .lean();

  return serializeConversation(updated);
};

/**
 * Staff inbox: lists conversations sorted by most recent activity.
 */
export const listStaffConversations = async (query = {}) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 30));
  const status = query.status && query.status !== 'ALL' ? query.status : null;
  const channel = query.channel || 'LIVE';
  const search = String(query.search || '').trim();

  const filter = {};
  if (channel && channel !== 'ALL') {
    filter.channel = channel;
  }
  if (status) {
    filter.status = status;
  }
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    filter.$or = [
      { contactName: regex },
      { contactPhone: regex },
      { conversationCode: regex },
      { vehicleCode: regex },
      { lastMessagePreview: regex },
    ];
  }

  const [docs, total, unreadTotalAgg] = await Promise.all([
    ChatConversation.find(filter)
      .sort({ lastMessageAt: -1, updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('assignedUserId', 'fullName email roleName')
      .lean(),
    ChatConversation.countDocuments(filter),
    ChatConversation.aggregate([
      { $match: channel && channel !== 'ALL' ? { channel } : {} },
      { $group: { _id: null, totalUnread: { $sum: { $ifNull: ['$unreadByStaff', 0] } } } },
    ]),
  ]);

  const totalUnread = unreadTotalAgg?.[0]?.totalUnread || 0;

  return {
    items: docs.map(serializeConversation),
    pagination: buildPaginationMeta(total, page, limit),
    totalUnread,
  };
};

/**
 * Staff opens a conversation: returns full message history and resets unreadByStaff.
 */
export const getStaffConversationDetail = async (idOrCode) => {
  const existing = await findConversationByIdOrCode(idOrCode);
  if (!existing) {
    throw new AppError('Không tìm thấy cuộc trò chuyện.', 404, 'CONVERSATION_NOT_FOUND');
  }

  let current = existing;
  if (Number(existing.unreadByStaff || 0) > 0) {
    current = await ChatConversation.findByIdAndUpdate(
      existing._id,
      { $set: { unreadByStaff: 0 } },
      { new: true },
    )
      .populate('assignedUserId', 'fullName email roleName')
      .lean();
  }

  const messages = await loadMessagesForConversation(current._id);
  const serializedConv = serializeConversation(current);
  emitConversationUpdated(serializedConv);

  return {
    conversation: serializedConv,
    messages,
  };
};

/**
 * Staff sends a reply to a customer conversation.
 */
export const sendStaffReply = async (idOrCode, { content, staffUser }) => {
  const text = String(content || '').trim();
  if (!text) {
    throw new AppError('Nội dung phản hồi không được để trống.', 422, 'VALIDATION_ERROR');
  }

  const existing = await findConversationByIdOrCode(idOrCode);
  if (!existing) {
    throw new AppError('Không tìm thấy cuộc trò chuyện.', 404, 'CONVERSATION_NOT_FOUND');
  }

  const now = new Date();
  const staffId = staffUser?._id || staffUser?.id;

  const createdMsg = await ChatMessage.create({
    conversationId: existing._id,
    senderType: SenderType.STAFF,
    senderUserId: staffId,
    content: text,
    sentAt: now,
  });

  const setPatch = {
    channel: 'LIVE',
    status: ConversationStatus.OPEN,
    lastMessageAt: now,
    lastMessagePreview: toPreview(text),
    lastMessageSender: SenderType.STAFF,
    unreadByStaff: 0,
  };
  if (!existing.assignedUserId && staffId) {
    setPatch.assignedUserId = staffId;
  }

  const updatedConv = await ChatConversation.findByIdAndUpdate(
    existing._id,
    {
      $set: setPatch,
      $inc: { unreadByCustomer: 1 },
    },
    { new: true },
  )
    .populate('assignedUserId', 'fullName email roleName')
    .lean();

  const serializedConv = serializeConversation(updatedConv);
  const serializedMsg = serializeMessage(
    createdMsg.toObject(),
    staffUser?.fullName || 'Tư vấn viên TrustCar',
  );

  emitLiveChatMessage({
    conversationCode: serializedConv.conversationCode,
    message: serializedMsg,
    conversation: serializedConv,
  });

  return {
    conversation: serializedConv,
    message: serializedMsg,
  };
};

/**
 * Staff updates conversation status (OPEN / CLOSED) or assigns it to themselves.
 */
export const updateStaffConversation = async (idOrCode, { status, assignToMe, staffUser }) => {
  const existing = await findConversationByIdOrCode(idOrCode);
  if (!existing) {
    throw new AppError('Không tìm thấy cuộc trò chuyện.', 404, 'CONVERSATION_NOT_FOUND');
  }

  const patch = {};
  if (status && Object.values(ConversationStatus).includes(status)) {
    patch.status = status;
  }
  if (assignToMe && (staffUser?._id || staffUser?.id)) {
    patch.assignedUserId = staffUser._id || staffUser.id;
  }

  if (Object.keys(patch).length === 0) {
    return serializeConversation(existing);
  }

  const updated = await ChatConversation.findByIdAndUpdate(
    existing._id,
    { $set: patch },
    { new: true },
  )
    .populate('assignedUserId', 'fullName email roleName')
    .lean();

  const serializedConv = serializeConversation(updated);
  emitConversationUpdated(serializedConv);
  return serializedConv;
};

/**
 * Automatically bridges a public Contact / Vehicle Enquiry (POST /api/v1/leads)
 * into a Live Consultation Chat conversation so staff see it immediately in
 * `/admin/tu-van` and can reply back-and-forth right on the web.
 */
export const syncEnquiryToLiveConversation = async ({
  lead,
  customer,
  user = null,
  fullName,
  phone,
  message,
  vehicleCode = null,
}) => {
  // Skip gracefully in isolated unit tests where MongoDB is disconnected and
  // ChatConversation is not spied/mocked.
  const canPersist =
    mongoose.connection.readyState === 1 || Boolean(ChatConversation.create?.mock);
  if (!canPersist) return null;

  const userId = user?._id || user?.id || null;
  const normalizedPhone = phone ? normalizePhone(phone) : null;
  const cleanName = String(fullName || user?.fullName || 'Khách hàng').trim();
  const bodyText = String(message || '').trim() || 'Yêu cầu tư vấn từ trang Liên hệ.';
  const formattedContent = lead?.leadCode
    ? `[Yêu cầu ${lead.leadCode}${vehicleCode ? ` · Xe ${vehicleCode}` : ''}]\n${bodyText}`
    : bodyText;

  // Reuse an existing OPEN LIVE conversation for this user/phone if one exists
  const orMatchers = [];
  if (userId) orMatchers.push({ userId });
  if (normalizedPhone) orMatchers.push({ contactPhone: normalizedPhone });

  let existing = null;
  if (orMatchers.length > 0) {
    existing = await ChatConversation.findOne({
      channel: 'LIVE',
      status: ConversationStatus.OPEN,
      $or: orMatchers,
    })
      .sort({ lastMessageAt: -1 })
      .populate('assignedUserId', 'fullName email roleName')
      .lean();
  }

  const now = new Date();

  if (existing) {
    const createdMsg = await ChatMessage.create({
      conversationId: existing._id,
      senderType: SenderType.CUSTOMER,
      content: formattedContent,
      sentAt: now,
    });

    const patch = {
      channel: 'LIVE',
      status: ConversationStatus.OPEN,
      lastMessageAt: now,
      lastMessagePreview: toPreview(formattedContent),
      lastMessageSender: SenderType.CUSTOMER,
    };
    if (userId && !existing.userId) patch.userId = userId;
    if (customer?._id && !existing.customerId) patch.customerId = customer._id;
    if (lead?._id) patch.leadId = lead._id;
    if (vehicleCode) patch.vehicleCode = vehicleCode;
    if (cleanName && !existing.contactName) patch.contactName = cleanName;
    if (normalizedPhone && !existing.contactPhone) patch.contactPhone = normalizedPhone;

    const updatedConv = await ChatConversation.findByIdAndUpdate(
      existing._id,
      { $set: patch, $inc: { unreadByStaff: 1 } },
      { new: true },
    )
      .populate('assignedUserId', 'fullName email roleName')
      .lean();

    const serializedConv = serializeConversation(updatedConv);
    const serializedMsg = serializeMessage(createdMsg.toObject(), serializedConv.contactName);
    emitLiveChatMessage({
      conversationCode: serializedConv.conversationCode,
      message: serializedMsg,
      conversation: serializedConv,
    });

    return serializedConv;
  }

  const conversationCode = generateConversationCode();
  const created = await ChatConversation.create({
    conversationCode,
    channel: 'LIVE',
    userId,
    customerId: customer?._id || null,
    leadId: lead?._id || null,
    contactName: cleanName,
    contactPhone: normalizedPhone,
    vehicleCode: vehicleCode || null,
    startedAt: now,
    lastMessageAt: now,
    lastMessagePreview: toPreview(formattedContent),
    lastMessageSender: SenderType.CUSTOMER,
    unreadByStaff: 1,
    unreadByCustomer: 0,
    status: ConversationStatus.OPEN,
  });

  await ChatMessage.create({
    conversationId: created._id,
    senderType: SenderType.SYSTEM,
    content: `Yêu cầu tư vấn${lead?.leadCode ? ` (${lead.leadCode})` : ''} đã được gửi tới nhân viên TrustCar. Bạn có thể nhắn tin trao đổi trực tiếp ngay tại đây!`,
    sentAt: now,
  });

  const firstMsg = await ChatMessage.create({
    conversationId: created._id,
    senderType: SenderType.CUSTOMER,
    content: formattedContent,
    sentAt: new Date(now.getTime() + 10),
  });

  const serializedConv = serializeConversation(created.toObject());
  const serializedMsg = serializeMessage(firstMsg.toObject(), cleanName);
  emitLiveChatMessage({
    conversationCode: serializedConv.conversationCode,
    message: serializedMsg,
    conversation: serializedConv,
  });

  return serializedConv;
};

/**
 * Lists LIVE consultation conversations strictly belonging to the signed-in user.
 */
export const listCustomerConversations = async (user = null) => {
  const userId = user?._id || user?.id || null;
  if (!userId) {
    return { items: [], totalUnread: 0 };
  }

  const orMatchers = [{ userId }];
  if (user?.phone) {
    const normalized = normalizePhone(user.phone);
    if (normalized) {
      orMatchers.push({ userId: null, contactPhone: normalized });
    }
  }

  const docs = await ChatConversation.find({
    channel: 'LIVE',
    $or: orMatchers,
  })
    .sort({ lastMessageAt: -1, updatedAt: -1 })
    .limit(30)
    .populate('assignedUserId', 'fullName email roleName')
    .lean();

  const items = docs.map(serializeConversation);
  const totalUnread = items.reduce((sum, c) => sum + Number(c.unreadByCustomer || 0), 0);

  return { items, totalUnread };
};

export default {
  startOrResumeLiveConversation,
  getPublicLiveConversation,
  sendCustomerLiveMessage,
  markCustomerLiveRead,
  listStaffConversations,
  getStaffConversationDetail,
  sendStaffReply,
  updateStaffConversation,
  syncEnquiryToLiveConversation,
  listCustomerConversations,
};

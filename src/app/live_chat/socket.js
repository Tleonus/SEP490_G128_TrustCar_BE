/**
 * @file src/app/live_chat/socket.js
 * @description Real-time Socket.IO hub for Customer <-> Showroom consultation chat.
 *
 * Rooms:
 * - `conv:<conversationCode>`: joined by the customer owning that code and any staff viewing it.
 * - `staff:inbox`: joined ONLY by authenticated ADMIN / SALES_STAFF sockets.
 *
 * Events emitted by server:
 * - `chat:message`              -> { conversationCode, message, conversation }
 * - `chat:conversation-updated` -> { conversation }
 * - `chat:typing`               -> { conversationCode, senderType, senderName, isTyping }
 */

import { Server } from 'socket.io';
import User from '../users/model.js';
import { TokenType, verifyTokenOfType, isTokenCurrent } from '../auth/tokens.js';
import { Roles } from '../../constants/appConstants.js';

const STAFF_ROLES = new Set([Roles.ADMIN, Roles.SALES_STAFF]);

let ioInstance = null;

export const conversationRoom = (conversationCode) => `conv:${conversationCode}`;
export const STAFF_INBOX_ROOM = 'staff:inbox';

const resolveStaffSocketUser = async (token) => {
  if (!token || typeof token !== 'string') return null;
  try {
    const cleanToken = token.startsWith('Bearer ') ? token.slice(7).trim() : token.trim();
    if (!cleanToken) return null;

    const decoded = verifyTokenOfType(cleanToken, TokenType.ACCESS);
    const user = await User.findById(decoded.userId)
      .select('+tokenVersion fullName email roleName roleNames isActive lockedUntil')
      .lean();

    if (!user || !user.isActive || !isTokenCurrent(decoded, user)) return null;
    if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) return null;

    const roleNames = Array.isArray(user.roleNames) && user.roleNames.length > 0
      ? user.roleNames
      : (user.roleName ? [user.roleName] : []);

    const isStaff = roleNames.some((role) => STAFF_ROLES.has(role));
    return {
      userId: user._id.toString(),
      fullName: user.fullName || 'Nhân viên TrustCar',
      roleName: user.roleName,
      roleNames,
      isStaff,
    };
  } catch {
    return null;
  }
};

export const initChatSocket = (httpServer, corsOptions = {}) => {
  const io = new Server(httpServer, {
    cors: {
      origin: corsOptions.origin || '*',
      methods: ['GET', 'POST'],
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.headers?.authorization || null;
    socket.data.user = await resolveStaffSocketUser(token);
    next();
  });

  io.on('connection', (socket) => {
    const authUser = socket.data.user;

    if (authUser?.isStaff) {
      socket.join(STAFF_INBOX_ROOM);
    }

    socket.on('chat:join', (payload = {}, ack) => {
      const code = typeof payload === 'string'
        ? payload.trim()
        : String(payload?.conversationCode || '').trim();
      if (!code || code.length > 120) {
        if (typeof ack === 'function') ack({ ok: false, error: 'INVALID_CONVERSATION_CODE' });
        return;
      }
      socket.join(conversationRoom(code));
      if (typeof ack === 'function') ack({ ok: true, conversationCode: code });
    });

    socket.on('chat:leave', (payload = {}) => {
      const code = typeof payload === 'string'
        ? payload.trim()
        : String(payload?.conversationCode || '').trim();
      if (code) {
        socket.leave(conversationRoom(code));
      }
    });

    socket.on('chat:typing', (payload = {}) => {
      const code = String(payload?.conversationCode || '').trim();
      if (!code) return;
      const isStaff = Boolean(authUser?.isStaff);
      socket.to(conversationRoom(code)).emit('chat:typing', {
        conversationCode: code,
        senderType: isStaff ? 'STAFF' : 'CUSTOMER',
        senderName: isStaff ? authUser.fullName : (payload?.senderName || 'Khách hàng'),
        isTyping: Boolean(payload?.isTyping),
      });
    });
  });

  ioInstance = io;
  return io;
};

export const getChatIO = () => ioInstance;

export const closeChatSocket = async () => {
  if (!ioInstance) return;
  const current = ioInstance;
  ioInstance = null;
  await new Promise((resolve) => current.close(() => resolve()));
};

export const emitLiveChatMessage = ({ conversationCode, message, conversation }) => {
  if (!ioInstance || !conversationCode) return;
  ioInstance.to(conversationRoom(conversationCode)).emit('chat:message', {
    conversationCode,
    message,
    conversation,
  });
  ioInstance.to(STAFF_INBOX_ROOM).emit('chat:conversation-updated', {
    conversation,
    latestMessage: message,
  });
};

export const emitConversationUpdated = (conversation) => {
  if (!ioInstance || !conversation?.conversationCode) return;
  ioInstance.to(conversationRoom(conversation.conversationCode)).emit('chat:conversation-updated', {
    conversation,
  });
  ioInstance.to(STAFF_INBOX_ROOM).emit('chat:conversation-updated', {
    conversation,
  });
};

export default {
  initChatSocket,
  getChatIO,
  closeChatSocket,
  emitLiveChatMessage,
  emitConversationUpdated,
  conversationRoom,
  STAFF_INBOX_ROOM,
};

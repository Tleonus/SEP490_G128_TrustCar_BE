/**
 * @file live-chat.test.js
 * @description Integration + real-time Socket.IO tests for Customer <-> Showroom live consultation chat.
 * Verifies:
 * 1. Customer starts a live conversation (persisted in ChatConversation + ChatMessage).
 * 2. Customer sends messages and can reload full message history.
 * 3. Staff (SALES_STAFF / ADMIN) lists conversations, reads detail (resets unreadByStaff), replies, and updates status.
 * 4. Unauthorized / CUSTOMER accounts cannot access /api/v1/manage/chat/*.
 * 5. Real-time Socket.IO delivery: staff reply arrives immediately on customer socket, and customer message arrives on staff socket.
 */

import http from 'http';
import mongoose from 'mongoose';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { setupAuthHarness } from './helpers/fakeAuthModels.js';

const h = await setupAuthHarness();
const { jest } = await import('@jest/globals');

const { default: ChatConversation } = await import('../src/app/live_chat/model.js');
const { default: ChatMessage } = await import('../src/app/live_chat/message.model.js');
const { default: Customer } = await import('../src/app/customers/model.js');
const { default: Lead } = await import('../src/app/leads/model.js');
const { default: Car } = await import('../src/app/cars/model.js');
const { signAccessToken } = await import('../src/app/auth/tokens.js');
const { initChatSocket, closeChatSocket } = await import('../src/app/live_chat/socket.js');

// ── In-memory stores for ChatConversation & ChatMessage ──────────────────────
let conversations = [];
let messages = [];

const cloneDoc = (doc) => ({ ...doc });

const withPopulateAndLean = (resolveFn) => ({
  sort() { return this; },
  skip() { return this; },
  limit() { return this; },
  select() { return this; },
  populate(field) {
    this._populateField = field;
    return this;
  },
  lean() {
    const val = resolveFn();
    if (Array.isArray(val)) {
      return Promise.resolve(val.map((item) => attachPopulate(item, this._populateField)));
    }
    return Promise.resolve(val ? attachPopulate(val, this._populateField) : null);
  },
  then(resolve, reject) {
    return this.lean().then(resolve, reject);
  },
});

const findStaffUser = (id) => {
  if (!id) return null;
  for (const u of h.users.values()) {
    if (u._id.toString() === id.toString()) return u;
  }
  return null;
};

const attachPopulate = (item, field) => {
  if (!item) return null;
  const copy = cloneDoc(item);
  if (field === 'assignedUserId' && copy.assignedUserId) {
    const staff = findStaffUser(copy.assignedUserId);
    if (staff) {
      copy.assignedUserId = {
        _id: staff._id,
        fullName: staff.fullName,
        email: staff.email,
        roleName: staff.roleName,
      };
    }
  }
  if (field === 'senderUserId' && copy.senderUserId) {
    const staff = findStaffUser(copy.senderUserId);
    if (staff) {
      copy.senderUserId = {
        _id: staff._id,
        fullName: staff.fullName,
        email: staff.email,
        roleName: staff.roleName,
      };
    }
  }
  return copy;
};

const matchFilter = (doc, filter = {}) => {
  if (filter.$or) {
    return filter.$or.some((sub) => matchFilter(doc, sub));
  }
  for (const [key, val] of Object.entries(filter)) {
    if (val instanceof RegExp) {
      if (!val.test(String(doc[key] || ''))) return false;
    } else if (doc[key]?.toString?.() !== val?.toString?.()) {
      return false;
    }
  }
  return true;
};

beforeAll(() => {
  jest.spyOn(Car, 'findOne').mockImplementation(() => ({
    select: () => ({ lean: async () => null }),
    lean: async () => null,
  }));
  jest.spyOn(Customer, 'findOne').mockImplementation(() => ({
    select: () => ({ lean: async () => null }),
    lean: async () => null,
  }));
  jest.spyOn(Customer, 'create').mockImplementation(async (doc) => ({
    _id: new mongoose.Types.ObjectId(),
    ...doc,
  }));
  jest.spyOn(Lead, 'findOne').mockImplementation(() => ({
    sort: () => ({ select: () => ({ lean: async () => null }) }),
    select: () => ({ lean: async () => null }),
    lean: async () => null,
  }));
  jest.spyOn(Lead, 'create').mockImplementation(async (doc) => ({
    _id: new mongoose.Types.ObjectId(),
    createdAt: new Date(),
    ...doc,
  }));

  jest.spyOn(ChatConversation, 'create').mockImplementation(async (doc) => {
    const record = {
      _id: new mongoose.Types.ObjectId(),
      status: 'OPEN',
      channel: 'LIVE',
      unreadByStaff: 0,
      unreadByCustomer: 0,
      assignedUserId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...doc,
    };
    conversations.push(record);
    return { ...record, toObject: () => cloneDoc(record) };
  });

  jest.spyOn(ChatConversation, 'findOne').mockImplementation((filter) =>
    withPopulateAndLean(() => conversations.find((c) => matchFilter(c, filter)) || null),
  );

  jest.spyOn(ChatConversation, 'find').mockImplementation((filter) =>
    withPopulateAndLean(() =>
      conversations
        .filter((c) => matchFilter(c, filter))
        .sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0)),
    ),
  );

  jest.spyOn(ChatConversation, 'countDocuments').mockImplementation(async (filter) =>
    conversations.filter((c) => matchFilter(c, filter)).length,
  );

  jest.spyOn(ChatConversation, 'aggregate').mockImplementation(async () => [
    { _id: null, totalUnread: conversations.reduce((sum, c) => sum + (c.unreadByStaff || 0), 0) },
  ]);

  const applyUpdate = (target, update = {}) => {
    if (!target) return null;
    if (update.$set) Object.assign(target, update.$set);
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc)) {
        target[k] = Number(target[k] || 0) + v;
      }
    }
    target.updatedAt = new Date();
    return target;
  };

  jest.spyOn(ChatConversation, 'findByIdAndUpdate').mockImplementation((id, update) =>
    withPopulateAndLean(() => {
      const target = conversations.find((c) => c._id.toString() === id.toString());
      return applyUpdate(target, update);
    }),
  );

  jest.spyOn(ChatConversation, 'findOneAndUpdate').mockImplementation((filter, update) =>
    withPopulateAndLean(() => {
      const target = conversations.find((c) => matchFilter(c, filter));
      return applyUpdate(target, update);
    }),
  );

  jest.spyOn(ChatMessage, 'create').mockImplementation(async (doc) => {
    const record = {
      _id: new mongoose.Types.ObjectId(),
      sentAt: new Date(),
      ...doc,
    };
    messages.push(record);
    return { ...record, toObject: () => cloneDoc(record) };
  });

  jest.spyOn(ChatMessage, 'find').mockImplementation((filter) =>
    withPopulateAndLean(() =>
      messages
        .filter((m) => matchFilter(m, filter))
        .sort((a, b) => new Date(a.sentAt) - new Date(b.sentAt)),
    ),
  );
});

beforeEach(() => {
  h.reset();
  conversations = [];
  messages = [];
});

afterEach(async () => {
  await closeChatSocket();
});

const makeTokenForRole = async (roleName, overrides = {}) => {
  const { id } = await h.createUser({
    roleName,
    fullName: roleName === 'SALES_STAFF' ? 'Tư vấn viên Minh' : 'Khách hàng A',
    ...overrides,
  });
  const user = await h.User.findById(id).select('+tokenVersion');
  return { user, token: signAccessToken(user) };
};

describe('Live Consultation Chat (REST + Socket.IO)', () => {
  test('customer starts conversation, sends messages, staff replies, and history persists', async () => {
    const { token: staffToken } = await makeTokenForRole('SALES_STAFF');
    const { token: customerToken } = await makeTokenForRole('CUSTOMER', {
      fullName: 'Nguyễn Minh Quân',
      phone: '0912345678',
    });
    const { token: otherCustomerToken } = await makeTokenForRole('CUSTOMER', {
      fullName: 'Khách Khác',
      phone: '0900000001',
    });

    // 1. Customer starts conversation (must be authenticated)
    const startRes = await request(h.app)
      .post('/api/v1/public/live-chat/conversations')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        customerName: 'Nguyễn Minh Quân',
        customerPhone: '0912345678',
        vehicleCode: 'TC-2026-0001',
        initialMessage: 'Xe này còn không shop?',
      })
      .expect(200);

    const convCode = startRes.body.data.conversation.conversationCode;
    expect(convCode).toMatch(/^LIVE-/);
    expect(startRes.body.data.messages.length).toBe(2); // system welcome + initial customer msg

    // Unauthenticated or different customer cannot read this conversation
    await request(h.app)
      .get(`/api/v1/public/live-chat/conversations/${convCode}`)
      .expect(401);
    await request(h.app)
      .get(`/api/v1/public/live-chat/conversations/${convCode}`)
      .set('Authorization', `Bearer ${otherCustomerToken}`)
      .expect(403);

    // 2. Staff lists conversations
    const listRes = await request(h.app)
      .get('/api/v1/manage/chat/conversations')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].conversationCode).toBe(convCode);
    expect(listRes.body.data[0].unreadByStaff).toBe(1);

    // 3. Staff opens conversation detail (resets unreadByStaff)
    const detailRes = await request(h.app)
      .get(`/api/v1/manage/chat/conversations/${convCode}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    expect(detailRes.body.data.conversation.unreadByStaff).toBe(0);
    expect(detailRes.body.data.messages).toHaveLength(2);

    // 4. Staff sends reply
    const replyRes = await request(h.app)
      .post(`/api/v1/manage/chat/conversations/${convCode}/messages`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ content: 'Chào anh Quân, xe vẫn còn tại showroom ạ!' })
      .expect(201);

    expect(replyRes.body.data.message.senderType).toBe('STAFF');
    expect(replyRes.body.data.message.senderName).toBe('Tư vấn viên Minh');
    expect(replyRes.body.data.conversation.unreadByCustomer).toBe(1);

    // 5. Customer reloads conversation and sees full persisted history
    const reloadRes = await request(h.app)
      .get(`/api/v1/public/live-chat/conversations/${convCode}`)
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200);

    expect(reloadRes.body.data.messages).toHaveLength(3);
    expect(reloadRes.body.data.messages[2].content).toBe('Chào anh Quân, xe vẫn còn tại showroom ạ!');
  });

  test('blocks unauthenticated and CUSTOMER accounts from /api/v1/manage/chat/*', async () => {
    const { token: customerToken } = await makeTokenForRole('CUSTOMER');

    await request(h.app).get('/api/v1/manage/chat/conversations').expect(401);
    await request(h.app).get('/api/v1/public/live-chat/my-conversations').expect(401);
    await request(h.app)
      .get('/api/v1/manage/chat/conversations')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(403);
  });

  test('delivers messages in real time over Socket.IO between customer and staff', async () => {
    const { token: staffToken } = await makeTokenForRole('SALES_STAFF');
    const { token: customerToken } = await makeTokenForRole('CUSTOMER', {
      fullName: 'Trần Lan Anh',
    });

    const httpServer = http.createServer(h.app);
    initChatSocket(httpServer, { origin: '*' });
    await new Promise((resolve) => httpServer.listen(0, resolve));
    const { port } = httpServer.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    let customerSocket;
    let staffSocket;

    try {
      const startRes = await request(httpServer)
        .post('/api/v1/public/live-chat/conversations')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerName: 'Trần Lan Anh', initialMessage: 'Xin chào showroom' })
        .expect(200);

      const convCode = startRes.body.data.conversation.conversationCode;

      customerSocket = ioClient(baseUrl, { transports: ['websocket'] });
      staffSocket = ioClient(baseUrl, {
        transports: ['websocket'],
        auth: { token: staffToken },
      });

      await Promise.all([
        new Promise((resolve) => customerSocket.on('connect', resolve)),
        new Promise((resolve) => staffSocket.on('connect', resolve)),
      ]);

      await new Promise((resolve) =>
        customerSocket.emit('chat:join', { conversationCode: convCode }, resolve),
      );
      await new Promise((resolve) =>
        staffSocket.emit('chat:join', { conversationCode: convCode }, resolve),
      );

      // Staff replies -> Customer receives chat:message in real time
      const customerReceived = new Promise((resolve) => {
        customerSocket.once('chat:message', resolve);
      });

      await request(httpServer)
        .post(`/api/v1/manage/chat/conversations/${convCode}/messages`)
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ content: 'Em chào chị Lan Anh, em hỗ trợ chị ngay ạ!' })
        .expect(201);

      const staffPush = await customerReceived;
      expect(staffPush.conversationCode).toBe(convCode);
      expect(staffPush.message.senderType).toBe('STAFF');
      expect(staffPush.message.content).toBe('Em chào chị Lan Anh, em hỗ trợ chị ngay ạ!');

      // Customer replies -> Staff receives chat:message in real time
      const staffReceived = new Promise((resolve) => {
        staffSocket.once('chat:message', resolve);
      });

      await request(httpServer)
        .post(`/api/v1/public/live-chat/conversations/${convCode}/messages`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ content: 'Cảm ơn em, gửi chị giá lăn bánh nhé.' })
        .expect(201);

      const custPush = await staffReceived;
      expect(custPush.message.senderType).toBe('CUSTOMER');
      expect(custPush.message.content).toBe('Cảm ơn em, gửi chị giá lăn bánh nhé.');
    } finally {
      customerSocket?.disconnect();
      staffSocket?.disconnect();
      await closeChatSocket();
      await new Promise((resolve) => httpServer.close(resolve));
    }
  });

  test('contact form POST /api/v1/leads bridges into staff inbox and customer my-conversations', async () => {
    const { token: staffToken } = await makeTokenForRole('SALES_STAFF');
    const { token: customerToken } = await makeTokenForRole('CUSTOMER', {
      fullName: 'Nguyen Duc Nguyen',
      phone: '0985469544',
    });

    const enquiryRes = await request(h.app)
      .post('/api/v1/leads')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        full_name: 'Nguyen Duc Nguyen',
        phone_number: '0985469544',
        email: 'nguyen@example.com',
        request_content: 'Tư vấn thủ tục trả góp ngân hàng',
      })
      .expect(201);

    const convCode = enquiryRes.body.data.conversationCode;
    expect(convCode).toMatch(/^LIVE-/);

    // Staff immediately sees the contact-form request in /api/v1/manage/chat/conversations
    const inboxRes = await request(h.app)
      .get('/api/v1/manage/chat/conversations')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    expect(inboxRes.body.data).toHaveLength(1);
    expect(inboxRes.body.data[0].conversationCode).toBe(convCode);
    expect(inboxRes.body.data[0].lastMessagePreview).toContain('Tư vấn thủ tục trả góp ngân hàng');

    // Customer sees their conversation in /api/v1/public/live-chat/my-conversations
    const myRes = await request(h.app)
      .get('/api/v1/public/live-chat/my-conversations')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200);

    expect(myRes.body.data.items).toHaveLength(1);
    expect(myRes.body.data.items[0].conversationCode).toBe(convCode);
  });
});

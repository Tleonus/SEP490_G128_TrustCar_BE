import mongoose from 'mongoose';
import { ConversationStatus } from '../../models/extendedEnums.js';

const { Schema } = mongoose;

const ChatConversationSchema = new Schema(
  {
    conversationCode: { type: String, required: true, unique: true, trim: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null, index: true },
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead', default: null, index: true },
    assignedUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    startedAt: { type: Date, default: Date.now },
    lastMessageAt: { type: Date, default: null },
    contactName: { type: String, default: null },
    contactPhone: { type: String, default: null },
    channel: { type: String, enum: ['AI', 'LIVE'], default: 'AI', index: true },
    vehicleCode: { type: String, default: null, trim: true },
    lastMessagePreview: { type: String, default: null },
    lastMessageSender: { type: String, default: null },
    unreadByStaff: { type: Number, default: 0, min: 0 },
    unreadByCustomer: { type: Number, default: 0, min: 0 },
    summary: { type: String, default: null },
    summaryUpdatedAt: { type: Date, default: null },
    lastSummarizedMessageAt: { type: Date, default: null },
    status: { type: String, enum: Object.values(ConversationStatus), default: ConversationStatus.OPEN },
  },
  { collection: 'chat_conversations', timestamps: true },
);

ChatConversationSchema.index({ assignedUserId: 1, status: 1, lastMessageAt: -1 });

export default mongoose.model('ChatConversation', ChatConversationSchema);

import mongoose from 'mongoose';
import { BlogCategory } from '../app/blog/model.js';

const { Schema } = mongoose;

export const BlogSourceType = Object.freeze({
  RSS: 'RSS',
  JSON_API: 'JSON_API',
});

export const BlogSyncStatus = Object.freeze({
  IDLE: 'IDLE',
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
});

const BlogSourceSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 140 },
    code: { type: String, required: true, unique: true, trim: true, lowercase: true },
    type: {
      type: String,
      enum: Object.values(BlogSourceType),
      default: BlogSourceType.RSS,
    },
    endpointUrl: { type: String, required: true, trim: true },
    defaultCategory: {
      type: String,
      enum: [BlogCategory.USED_CAR_MARKET, BlogCategory.BUYING_GUIDE, BlogCategory.CAR_REVIEW],
      default: BlogCategory.USED_CAR_MARKET,
    },
    keywords: [{ type: String, trim: true }],
    requireApproval: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true, index: true },
    syncIntervalHours: { type: Number, default: 4, min: 1, max: 168 },
    maxItemsPerSync: { type: Number, default: 10, min: 1, max: 30 },

    lastSyncedAt: { type: Date, default: null },
    lastStatus: {
      type: String,
      enum: Object.values(BlogSyncStatus),
      default: BlogSyncStatus.IDLE,
    },
    lastMessage: { type: String, default: '' },
    totalFetched: { type: Number, default: 0, min: 0 },
    lastFetchedCount: { type: Number, default: 0, min: 0 },
  },
  { collection: 'blog_sources', timestamps: true },
);

export default mongoose.model('BlogSource', BlogSourceSchema);

import mongoose from 'mongoose';
import { BlogSyncStatus } from './source.model.js';

const { Schema } = mongoose;

const BlogSyncLogSchema = new Schema(
  {
    sourceId: { type: Schema.Types.ObjectId, ref: 'BlogSource', default: null, index: true },
    sourceName: { type: String, required: true, trim: true },
    trigger: { type: String, enum: ['MANUAL', 'AUTO'], default: 'MANUAL' },
    addedCount: { type: Number, default: 0 },
    skippedCount: { type: Number, default: 0 },
    status: {
      type: String,
      enum: [BlogSyncStatus.SUCCESS, BlogSyncStatus.FAILED],
      default: BlogSyncStatus.SUCCESS,
    },
    message: { type: String, default: '' },
    triggeredBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { collection: 'blog_sync_logs', timestamps: true },
);

BlogSyncLogSchema.index({ createdAt: -1 });

export default mongoose.model('BlogSyncLog', BlogSyncLogSchema);

import mongoose from 'mongoose';

const { Schema } = mongoose;

export const BlogOrigin = Object.freeze({
  SHOWROOM: 'SHOWROOM',
  API: 'API',
});

export const BlogCategory = Object.freeze({
  PROMOTION: 'PROMOTION',
  ANNOUNCEMENT: 'ANNOUNCEMENT',
  USED_CAR_MARKET: 'USED_CAR_MARKET',
  BUYING_GUIDE: 'BUYING_GUIDE',
  CAR_REVIEW: 'CAR_REVIEW',
});

export const BlogStatus = Object.freeze({
  PUBLISHED: 'PUBLISHED',
  PENDING: 'PENDING',
  DRAFT: 'DRAFT',
  HIDDEN: 'HIDDEN',
});

const BlogPostSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 240 },
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true, index: true },
    excerpt: { type: String, default: '', trim: true, maxlength: 600 },
    content: { type: String, default: '' },
    coverImage: { type: String, default: null, trim: true },

    origin: {
      type: String,
      enum: Object.values(BlogOrigin),
      default: BlogOrigin.SHOWROOM,
      index: true,
    },
    category: {
      type: String,
      enum: Object.values(BlogCategory),
      default: BlogCategory.ANNOUNCEMENT,
      index: true,
    },
    status: {
      type: String,
      enum: Object.values(BlogStatus),
      default: BlogStatus.PUBLISHED,
      index: true,
    },

    isPinned: { type: Boolean, default: false, index: true },
    showInPromoStrip: { type: Boolean, default: false, index: true },
    promoStartDate: { type: Date, default: null },
    promoEndDate: { type: Date, default: null },
    tags: [{ type: String, trim: true }],
    linkedCarIds: [{ type: Schema.Types.ObjectId, ref: 'Car' }],

    authorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    authorName: { type: String, default: 'Ban Truyền Thông TrustCar', trim: true },

    // External API / RSS metadata (populated when origin === 'API')
    sourceId: { type: Schema.Types.ObjectId, ref: 'BlogSource', default: null, index: true },
    sourceName: { type: String, default: 'TrustCar Showroom', trim: true },
    sourceUrl: { type: String, default: null, trim: true },
    externalGuid: { type: String, default: null, trim: true },

    views: { type: Number, default: 0, min: 0 },
    readingMinutes: { type: Number, default: 3, min: 1 },
    publishedAt: { type: Date, default: Date.now, index: true },
  },
  { collection: 'blog_posts', timestamps: true },
);

// Prevent duplicate external articles from the same URL while allowing null for showroom posts
BlogPostSchema.index(
  { sourceUrl: 1 },
  { unique: true, partialFilterExpression: { sourceUrl: { $type: 'string', $gt: '' } } },
);
BlogPostSchema.index({ status: 1, isPinned: -1, publishedAt: -1 });
BlogPostSchema.index({ status: 1, origin: 1, category: 1, publishedAt: -1 });

export default mongoose.model('BlogPost', BlogPostSchema);

/**
 * @file blog/service.js
 * @description Business logic for Public Blog (/tin-tuc) and Admin Blog Management.
 */

import BlogPost, { BlogOrigin, BlogStatus } from './model.js';
import BlogSource from '../../models/BlogSource.js';
import BlogSyncLog from '../../models/BlogSyncLog.js';
import { AppError } from '../../utils/apiResponse.js';
import {
  assertSafeExternalUrl,
  ensureBlogSeeded,
  generateUniqueSlug,
  slugifyVietnamese,
  syncAllActiveSources,
  syncSingleSource,
} from '../../helpers/blog/blogSyncService.js';

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeStringArray(val) {
  if (Array.isArray(val)) {
    return val.map((v) => String(v || '').trim()).filter(Boolean);
  }
  if (typeof val === 'string') {
    return val.split(',').map((v) => v.trim()).filter(Boolean);
  }
  return [];
}

function estimateReadingMinutes(content = '', excerpt = '') {
  const words = `${content} ${excerpt}`.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

// ── Public queries ───────────────────────────────────────────────────────────

export async function listPublicPosts(query = {}) {
  await ensureBlogSeeded();

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(24, Math.max(1, Number(query.limit) || 9));
  const filter = { status: BlogStatus.PUBLISHED };

  if (query.category && query.category !== 'ALL') {
    filter.category = query.category;
  }
  if (query.origin && query.origin !== 'ALL') {
    filter.origin = query.origin;
  }
  if (query.search && String(query.search).trim()) {
    const rx = new RegExp(escapeRegex(String(query.search).trim()), 'i');
    filter.$or = [
      { title: rx },
      { excerpt: rx },
      { tags: rx },
      { sourceName: rx },
    ];
  }

  const [items, total, promoStrip, featured, lastSource, categoryAgg] = await Promise.all([
    BlogPost.find(filter)
      .sort({ isPinned: -1, publishedAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select('-content')
      .lean(),
    BlogPost.countDocuments(filter),
    BlogPost.findOne({ status: BlogStatus.PUBLISHED, showInPromoStrip: true })
      .sort({ updatedAt: -1 })
      .select('title slug category promoStartDate promoEndDate sourceName')
      .lean(),
    BlogPost.find({ status: BlogStatus.PUBLISHED })
      .sort({ isPinned: -1, publishedAt: -1 })
      .limit(4)
      .select('-content')
      .lean(),
    BlogSource.findOne({ lastSyncedAt: { $ne: null } })
      .sort({ lastSyncedAt: -1 })
      .select('lastSyncedAt')
      .lean(),
    BlogPost.aggregate([
      { $match: { status: BlogStatus.PUBLISHED } },
      { $group: { _id: '$category', count: { $sum: 1 } } },
    ]),
  ]);

  const categoryCounts = {};
  let totalPublished = 0;
  for (const row of categoryAgg) {
    categoryCounts[row._id] = row.count;
    totalPublished += row.count;
  }

  return {
    items,
    promoStrip: promoStrip || null,
    featured,
    lastSyncedAt: lastSource?.lastSyncedAt || null,
    counts: { totalPublished, byCategory: categoryCounts },
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getPublicPostBySlug(slug) {
  await ensureBlogSeeded();

  const post = await BlogPost.findOneAndUpdate(
    { slug: String(slug || '').toLowerCase(), status: BlogStatus.PUBLISHED },
    { $inc: { views: 1 } },
    { new: true },
  )
    .populate({
      path: 'linkedCarIds',
      select: 'vehicleCode brand model year price mileage status images coverImage',
    })
    .lean();

  if (!post) {
    throw new AppError('Không tìm thấy bài viết.', 404, 'BLOG_POST_NOT_FOUND');
  }

  const related = await BlogPost.find({
    status: BlogStatus.PUBLISHED,
    _id: { $ne: post._id },
    $or: [{ category: post.category }, { origin: post.origin }],
  })
    .sort({ isPinned: -1, publishedAt: -1 })
    .limit(3)
    .select('-content')
    .lean();

  return { post, related };
}

// ── Admin management ─────────────────────────────────────────────────────────

export async function getAdminStats() {
  await ensureBlogSeeded();

  const [total, showroomCount, apiCount, pendingCount, draftCount, activeSourcesCount, totalSourcesCount, lastSource] =
    await Promise.all([
      BlogPost.countDocuments(),
      BlogPost.countDocuments({ origin: BlogOrigin.SHOWROOM }),
      BlogPost.countDocuments({ origin: BlogOrigin.API }),
      BlogPost.countDocuments({ status: BlogStatus.PENDING }),
      BlogPost.countDocuments({ status: BlogStatus.DRAFT }),
      BlogSource.countDocuments({ isActive: true }),
      BlogSource.countDocuments(),
      BlogSource.findOne({ lastSyncedAt: { $ne: null } })
        .sort({ lastSyncedAt: -1 })
        .select('lastSyncedAt')
        .lean(),
    ]);

  return {
    total,
    showroomCount,
    apiCount,
    pendingCount,
    draftCount,
    activeSourcesCount,
    totalSourcesCount,
    lastSyncedAt: lastSource?.lastSyncedAt || null,
  };
}

export async function listAdminPosts(query = {}) {
  await ensureBlogSeeded();

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(query.limit) || 10));
  const filter = {};

  if (query.status && query.status !== 'ALL') filter.status = query.status;
  if (query.origin && query.origin !== 'ALL') filter.origin = query.origin;
  if (query.category && query.category !== 'ALL') filter.category = query.category;
  if (query.search && String(query.search).trim()) {
    const rx = new RegExp(escapeRegex(String(query.search).trim()), 'i');
    filter.$or = [{ title: rx }, { excerpt: rx }, { sourceName: rx }, { tags: rx }];
  }

  let sort = { isPinned: -1, createdAt: -1 };
  if (query.sort === 'views') sort = { views: -1, createdAt: -1 };
  else if (query.sort === 'oldest') sort = { createdAt: 1 };

  const [items, total] = await Promise.all([
    BlogPost.find(filter)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    BlogPost.countDocuments(filter),
  ]);

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getAdminPostById(id) {
  const post = await BlogPost.findById(id).lean();
  if (!post) throw new AppError('Không tìm thấy bài viết.', 404, 'BLOG_POST_NOT_FOUND');
  return post;
}

export async function createShowroomPost(payload, user) {
  await ensureBlogSeeded();

  const slug = await generateUniqueSlug(payload.slug || payload.title);
  if (payload.showInPromoStrip) {
    await BlogPost.updateMany({ showInPromoStrip: true }, { $set: { showInPromoStrip: false } });
  }

  const post = await BlogPost.create({
    title: payload.title,
    slug,
    excerpt: payload.excerpt || String(payload.content || '').slice(0, 220),
    content: payload.content || '',
    coverImage: payload.coverImage || null,
    origin: BlogOrigin.SHOWROOM,
    category: payload.category,
    status: payload.status || BlogStatus.PUBLISHED,
    isPinned: Boolean(payload.isPinned),
    showInPromoStrip: Boolean(payload.showInPromoStrip),
    promoStartDate: payload.promoStartDate || null,
    promoEndDate: payload.promoEndDate || null,
    tags: normalizeStringArray(payload.tags),
    linkedCarIds: Array.isArray(payload.linkedCarIds) ? payload.linkedCarIds : [],
    authorId: user?._id || null,
    authorName: user?.fullName || user?.name || 'Ban Truyền Thông TrustCar',
    sourceName: 'TrustCar Showroom',
    readingMinutes: estimateReadingMinutes(payload.content, payload.excerpt),
    publishedAt: payload.publishedAt || new Date(),
  });

  return post.toObject();
}

export async function updatePost(id, payload) {
  const post = await BlogPost.findById(id);
  if (!post) throw new AppError('Không tìm thấy bài viết.', 404, 'BLOG_POST_NOT_FOUND');

  if (payload.showInPromoStrip && !post.showInPromoStrip) {
    await BlogPost.updateMany({ _id: { $ne: post._id }, showInPromoStrip: true }, { $set: { showInPromoStrip: false } });
  }

  if (payload.title && payload.title !== post.title && !payload.slug) {
    post.title = payload.title;
  } else if (payload.title) {
    post.title = payload.title;
  }
  if (payload.slug && payload.slug !== post.slug) {
    post.slug = await generateUniqueSlug(payload.slug, post._id);
  }
  if (payload.excerpt !== undefined) post.excerpt = payload.excerpt;
  if (payload.content !== undefined) {
    post.content = payload.content;
    post.readingMinutes = estimateReadingMinutes(payload.content, post.excerpt);
  }
  if (payload.coverImage !== undefined) post.coverImage = payload.coverImage || null;
  if (payload.category !== undefined) post.category = payload.category;
  if (payload.status !== undefined) {
    post.status = payload.status;
    if (payload.status === BlogStatus.PUBLISHED && !post.publishedAt) {
      post.publishedAt = new Date();
    }
  }
  if (payload.isPinned !== undefined) post.isPinned = Boolean(payload.isPinned);
  if (payload.showInPromoStrip !== undefined) post.showInPromoStrip = Boolean(payload.showInPromoStrip);
  if (payload.promoStartDate !== undefined) post.promoStartDate = payload.promoStartDate || null;
  if (payload.promoEndDate !== undefined) post.promoEndDate = payload.promoEndDate || null;
  if (payload.tags !== undefined) post.tags = normalizeStringArray(payload.tags);
  if (payload.linkedCarIds !== undefined) post.linkedCarIds = payload.linkedCarIds;

  await post.save();
  return post.toObject();
}

export async function updatePostStatus(id, status) {
  const post = await BlogPost.findById(id);
  if (!post) throw new AppError('Không tìm thấy bài viết.', 404, 'BLOG_POST_NOT_FOUND');
  post.status = status;
  if (status === BlogStatus.PUBLISHED && !post.publishedAt) {
    post.publishedAt = new Date();
  }
  await post.save();
  return post.toObject();
}

export async function togglePostPin(id, { isPinned, showInPromoStrip }) {
  const post = await BlogPost.findById(id);
  if (!post) throw new AppError('Không tìm thấy bài viết.', 404, 'BLOG_POST_NOT_FOUND');

  if (typeof isPinned === 'boolean') post.isPinned = isPinned;
  if (typeof showInPromoStrip === 'boolean') {
    if (showInPromoStrip) {
      await BlogPost.updateMany({ _id: { $ne: post._id }, showInPromoStrip: true }, { $set: { showInPromoStrip: false } });
    }
    post.showInPromoStrip = showInPromoStrip;
  }

  await post.save();
  return post.toObject();
}

export async function deletePost(id) {
  const deleted = await BlogPost.findByIdAndDelete(id);
  if (!deleted) throw new AppError('Không tìm thấy bài viết.', 404, 'BLOG_POST_NOT_FOUND');
  return { deletedId: id };
}

// ── External API/RSS sources management ──────────────────────────────────────

export async function listSourcesAndLogs() {
  await ensureBlogSeeded();
  const [sources, logs] = await Promise.all([
    BlogSource.find().sort({ createdAt: 1 }).lean(),
    BlogSyncLog.find().sort({ createdAt: -1 }).limit(15).lean(),
  ]);
  return { sources, logs };
}

export async function createSource(payload) {
  await ensureBlogSeeded();
  const safeUrl = assertSafeExternalUrl(payload.endpointUrl);
  const codeBase = slugifyVietnamese(payload.code || payload.name);
  let code = codeBase;
  let i = 1;
  while (await BlogSource.exists({ code })) {
    i += 1;
    code = `${codeBase}-${i}`;
  }

  const src = await BlogSource.create({
    name: payload.name,
    code,
    type: payload.type || 'RSS',
    endpointUrl: safeUrl,
    defaultCategory: payload.defaultCategory,
    keywords: normalizeStringArray(payload.keywords),
    requireApproval: payload.requireApproval !== undefined ? Boolean(payload.requireApproval) : true,
    isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : true,
    syncIntervalHours: Number(payload.syncIntervalHours) || 4,
    maxItemsPerSync: Number(payload.maxItemsPerSync) || 10,
  });
  return src.toObject();
}

export async function updateSource(id, payload) {
  const src = await BlogSource.findById(id);
  if (!src) throw new AppError('Không tìm thấy nguồn API.', 404, 'BLOG_SOURCE_NOT_FOUND');

  if (payload.endpointUrl) src.endpointUrl = assertSafeExternalUrl(payload.endpointUrl);
  if (payload.name !== undefined) src.name = payload.name;
  if (payload.type !== undefined) src.type = payload.type;
  if (payload.defaultCategory !== undefined) src.defaultCategory = payload.defaultCategory;
  if (payload.keywords !== undefined) src.keywords = normalizeStringArray(payload.keywords);
  if (payload.requireApproval !== undefined) src.requireApproval = Boolean(payload.requireApproval);
  if (payload.isActive !== undefined) src.isActive = Boolean(payload.isActive);
  if (payload.syncIntervalHours !== undefined) src.syncIntervalHours = Number(payload.syncIntervalHours);
  if (payload.maxItemsPerSync !== undefined) src.maxItemsPerSync = Number(payload.maxItemsPerSync);

  await src.save();
  return src.toObject();
}

export async function deleteSource(id) {
  const deleted = await BlogSource.findByIdAndDelete(id);
  if (!deleted) throw new AppError('Không tìm thấy nguồn API.', 404, 'BLOG_SOURCE_NOT_FOUND');
  return { deletedId: id };
}

export async function triggerSyncSource(id, userId) {
  const src = await BlogSource.findById(id);
  if (!src) throw new AppError('Không tìm thấy nguồn API.', 404, 'BLOG_SOURCE_NOT_FOUND');
  return syncSingleSource(src, { trigger: 'MANUAL', userId });
}

export async function triggerSyncAll(userId) {
  return syncAllActiveSources({ trigger: 'MANUAL', userId });
}

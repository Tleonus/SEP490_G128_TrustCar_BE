/**
 * @file blogController.js
 * @description HTTP handlers for Public Blog (/public/blog) & Admin Blog Management (/manage/blog).
 */

import * as blogService from '../services/blogService.js';
import { sendSuccess, sendPaginated } from '../utils/apiResponse.js';

export const listPublic = async (req, res, next) => {
  try {
    const result = await blogService.listPublicPosts(req.query);
    return sendSuccess(res, 200, 'Blog posts fetched.', {
      items: result.items,
      promoStrip: result.promoStrip,
      featured: result.featured,
      lastSyncedAt: result.lastSyncedAt,
      counts: result.counts,
    }, {
      page: result.pagination.page,
      limit: result.pagination.limit,
      total: result.pagination.total,
      totalPages: result.pagination.totalPages,
      hasNext: result.pagination.page < result.pagination.totalPages,
      hasPrev: result.pagination.page > 1,
    });
  } catch (error) { return next(error); }
};

export const getPublicDetail = async (req, res, next) => {
  try {
    const data = await blogService.getPublicPostBySlug(req.params.slug);
    return sendSuccess(res, 200, 'Blog post fetched.', data);
  } catch (error) { return next(error); }
};

export const getStats = async (_req, res, next) => {
  try {
    const stats = await blogService.getAdminStats();
    return sendSuccess(res, 200, 'Blog stats fetched.', stats);
  } catch (error) { return next(error); }
};

export const listAdmin = async (req, res, next) => {
  try {
    const { items, pagination } = await blogService.listAdminPosts(req.query);
    return sendPaginated(res, 'Admin blog posts fetched.', items, pagination);
  } catch (error) { return next(error); }
};

export const getAdminOne = async (req, res, next) => {
  try {
    const post = await blogService.getAdminPostById(req.params.id);
    return sendSuccess(res, 200, 'Blog post fetched.', post);
  } catch (error) { return next(error); }
};

export const createPost = async (req, res, next) => {
  try {
    const post = await blogService.createShowroomPost(req.body, req.user);
    return sendSuccess(res, 201, 'Blog post created.', post);
  } catch (error) { return next(error); }
};

export const updatePost = async (req, res, next) => {
  try {
    const post = await blogService.updatePost(req.params.id, req.body);
    return sendSuccess(res, 200, 'Blog post updated.', post);
  } catch (error) { return next(error); }
};

export const updateStatus = async (req, res, next) => {
  try {
    const post = await blogService.updatePostStatus(req.params.id, req.body.status);
    return sendSuccess(res, 200, 'Blog post status updated.', post);
  } catch (error) { return next(error); }
};

export const togglePin = async (req, res, next) => {
  try {
    const post = await blogService.togglePostPin(req.params.id, req.body);
    return sendSuccess(res, 200, 'Blog post display settings updated.', post);
  } catch (error) { return next(error); }
};

export const deletePost = async (req, res, next) => {
  try {
    const data = await blogService.deletePost(req.params.id);
    return sendSuccess(res, 200, 'Blog post deleted.', data);
  } catch (error) { return next(error); }
};

export const listSources = async (_req, res, next) => {
  try {
    const data = await blogService.listSourcesAndLogs();
    return sendSuccess(res, 200, 'Blog API sources fetched.', data);
  } catch (error) { return next(error); }
};

export const createSource = async (req, res, next) => {
  try {
    const src = await blogService.createSource(req.body);
    return sendSuccess(res, 201, 'Blog API source created.', src);
  } catch (error) { return next(error); }
};

export const updateSource = async (req, res, next) => {
  try {
    const src = await blogService.updateSource(req.params.id, req.body);
    return sendSuccess(res, 200, 'Blog API source updated.', src);
  } catch (error) { return next(error); }
};

export const deleteSource = async (req, res, next) => {
  try {
    const data = await blogService.deleteSource(req.params.id);
    return sendSuccess(res, 200, 'Blog API source deleted.', data);
  } catch (error) { return next(error); }
};

export const syncSource = async (req, res, next) => {
  try {
    const result = await blogService.triggerSyncSource(req.params.id, req.userId);
    return sendSuccess(res, 200, result.message, result);
  } catch (error) { return next(error); }
};

export const syncAllSources = async (req, res, next) => {
  try {
    const result = await blogService.triggerSyncAll(req.userId);
    return sendSuccess(res, 200, `Đã đồng bộ ${result.totalSources} nguồn (+${result.totalAdded} bài mới).`, result);
  } catch (error) { return next(error); }
};

export default {
  listPublic,
  getPublicDetail,
  getStats,
  listAdmin,
  getAdminOne,
  createPost,
  updatePost,
  updateStatus,
  togglePin,
  deletePost,
  listSources,
  createSource,
  updateSource,
  deleteSource,
  syncSource,
  syncAllSources,
};

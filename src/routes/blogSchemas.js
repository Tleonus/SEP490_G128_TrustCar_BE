import Joi from 'joi';
import { BlogCategory, BlogOrigin, BlogStatus } from '../models/BlogPost.js';
import { BlogSourceType } from '../models/BlogSource.js';

const objectId = Joi.string().hex().length(24);
const categoryValues = Object.values(BlogCategory);
const statusValues = Object.values(BlogStatus);
const originValues = Object.values(BlogOrigin);

export const listPublicQuery = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(24).default(9),
  category: Joi.string().valid('ALL', ...categoryValues).optional(),
  origin: Joi.string().valid('ALL', ...originValues).optional(),
  search: Joi.string().trim().max(120).allow('').optional(),
});

export const listAdminQuery = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(50).default(10),
  category: Joi.string().valid('ALL', ...categoryValues).optional(),
  origin: Joi.string().valid('ALL', ...originValues).optional(),
  status: Joi.string().valid('ALL', ...statusValues).optional(),
  sort: Joi.string().valid('newest', 'oldest', 'views').default('newest'),
  search: Joi.string().trim().max(120).allow('').optional(),
});

export const createPostSchema = Joi.object({
  title: Joi.string().trim().min(5).max(240).required(),
  slug: Joi.string().trim().max(120).allow('', null).optional(),
  excerpt: Joi.string().trim().max(600).allow('', null).optional(),
  content: Joi.string().trim().min(10).required(),
  coverImage: Joi.string().uri({ scheme: ['http', 'https'] }).allow('', null).optional(),
  category: Joi.string().valid(...categoryValues).default(BlogCategory.PROMOTION),
  status: Joi.string().valid(BlogStatus.PUBLISHED, BlogStatus.DRAFT, BlogStatus.HIDDEN).default(BlogStatus.PUBLISHED),
  isPinned: Joi.boolean().default(false),
  showInPromoStrip: Joi.boolean().default(false),
  promoStartDate: Joi.date().iso().allow(null, '').optional(),
  promoEndDate: Joi.date().iso().allow(null, '').optional(),
  tags: Joi.alternatives().try(Joi.array().items(Joi.string().trim().max(40)), Joi.string().allow('')).optional(),
  linkedCarIds: Joi.array().items(objectId).max(8).optional(),
  publishedAt: Joi.date().iso().allow(null, '').optional(),
});

export const updatePostSchema = createPostSchema.fork(['title', 'content'], (s) => s.optional()).keys({
  status: Joi.string().valid(...statusValues).optional(),
});

export const updateStatusSchema = Joi.object({
  status: Joi.string().valid(...statusValues).required(),
});

export const togglePinSchema = Joi.object({
  isPinned: Joi.boolean().optional(),
  showInPromoStrip: Joi.boolean().optional(),
}).or('isPinned', 'showInPromoStrip');

export const createSourceSchema = Joi.object({
  name: Joi.string().trim().min(2).max(140).required(),
  code: Joi.string().trim().max(60).allow('', null).optional(),
  type: Joi.string().valid(...Object.values(BlogSourceType)).default(BlogSourceType.RSS),
  endpointUrl: Joi.string().uri({ scheme: ['http', 'https'] }).required(),
  defaultCategory: Joi.string()
    .valid(BlogCategory.USED_CAR_MARKET, BlogCategory.BUYING_GUIDE, BlogCategory.CAR_REVIEW)
    .default(BlogCategory.USED_CAR_MARKET),
  keywords: Joi.alternatives().try(Joi.array().items(Joi.string().trim().max(50)), Joi.string().allow('')).optional(),
  requireApproval: Joi.boolean().default(true),
  isActive: Joi.boolean().default(true),
  syncIntervalHours: Joi.number().integer().min(1).max(168).default(4),
  maxItemsPerSync: Joi.number().integer().min(1).max(30).default(10),
});

export const updateSourceSchema = createSourceSchema.fork(['name', 'endpointUrl'], (s) => s.optional());

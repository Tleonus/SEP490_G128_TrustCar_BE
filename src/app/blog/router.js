/**
 * @file src/app/blog/router.js
 * @description Public & Management routes for Blog / Tin tức & External Used-Car API Sync.
 *
 * Mounted in src/routes/index.js:
 *   /api/v1/public/blog   → publicRouter (no auth)
 *   /api/v1/manage/blog   → manageRouter (verifyToken + ADMIN | SALES_STAFF)
 */

import { Router } from 'express';
import * as controller from './controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { authorizeRoles } from '../../middlewares/roleMiddleware.js';
import { validate, validateQuery, validateParams, objectIdParamSchema } from '../../middlewares/validateMiddleware.js';
import { Roles } from '../../constants/appConstants.js';
import {
  listPublicQuery,
  listAdminQuery,
  createPostSchema,
  updatePostSchema,
  updateStatusSchema,
  togglePinSchema,
  createSourceSchema,
  updateSourceSchema,
} from './validator.js';

// ── Public Router (unauthenticated) ─────────────────────────────────────────
export const publicRouter = Router();
publicRouter.get('/', validateQuery(listPublicQuery), controller.listPublic);
publicRouter.get('/:slug', controller.getPublicDetail);

// ── Admin / Staff Management Router ─────────────────────────────────────────
export const manageRouter = Router();
manageRouter.use(verifyToken, authorizeRoles(Roles.ADMIN, Roles.SALES_STAFF));

const byId = validateParams(objectIdParamSchema);

manageRouter.get('/stats', controller.getStats);

// Posts CRUD & moderation
manageRouter.get('/posts', validateQuery(listAdminQuery), controller.listAdmin);
manageRouter.get('/posts/:id', byId, controller.getAdminOne);
manageRouter.post('/posts', validate(createPostSchema), controller.createPost);
manageRouter.put('/posts/:id', byId, validate(updatePostSchema), controller.updatePost);
manageRouter.patch('/posts/:id/status', byId, validate(updateStatusSchema), controller.updateStatus);
manageRouter.patch('/posts/:id/pin', byId, validate(togglePinSchema), controller.togglePin);
manageRouter.delete('/posts/:id', byId, controller.deletePost);

// External used-car API / RSS sources & manual sync triggers
manageRouter.get('/sources', controller.listSources);
manageRouter.post('/sources', validate(createSourceSchema), controller.createSource);
manageRouter.put('/sources/:id', byId, validate(updateSourceSchema), controller.updateSource);
manageRouter.delete('/sources/:id', byId, controller.deleteSource);
manageRouter.post('/sources/sync-all', controller.syncAllSources);
manageRouter.post('/sources/:id/sync', byId, controller.syncSource);

export default { publicRouter, manageRouter };

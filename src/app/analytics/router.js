/**
 * @file src/app/analytics/router.js
 * @description KAN-100 — Admin analytics dashboard, mounted at
 *              /api/v1/manage/analytics. All routes require Admin role.
 */

import { Router } from 'express';
import * as analyticsController from './controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireAdmin } from '../../middlewares/roleMiddleware.js';
import { validateQueryStrict } from '../appointments/validator.js';
import { analyticsOverviewQuery } from './validator.js';

const router = Router();

router.use(verifyToken, requireAdmin);

/** @route GET /manage/analytics/overview?from&to */
router.get(
  '/overview',
  validateQueryStrict(analyticsOverviewQuery),
  analyticsController.getOverview,
);

export default router;

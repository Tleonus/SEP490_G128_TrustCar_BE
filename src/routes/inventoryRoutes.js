/**
 * @file inventoryRoutes.js
 * @description Router for inventory aging and markdown execution.
 *
 * Pricing is a commercial responsibility: only ADMIN and SALES_STAFF may read
 * the aging buckets or execute a markdown. Authenticated non-staff accounts
 * (CUSTOMER, INSPECTOR) are rejected — the aging view exposes internal margin
 * data and the markdown endpoint mutates prices.
 */

import { Router } from 'express';
import * as inventoryController from '../controllers/inventoryController.js';
import { verifyToken as authMiddleware } from '../middlewares/authMiddleware.js';
import { requirePermission, requireRole } from '../middlewares/roleMiddleware.js';
import { Permissions, Roles } from '../constants/appConstants.js';

const router = Router();

const pricingStaff = [
  authMiddleware,
  requireRole(Roles.ADMIN, Roles.SALES_STAFF),
  requirePermission(Permissions.CAR_UPDATE),
];

// GET /api/v1/inventory/aging
router.get('/aging', ...pricingStaff, inventoryController.getAgingCars);

// POST /api/v1/inventory/aging/execute-markdown
router.post('/aging/execute-markdown', ...pricingStaff, inventoryController.executeMarkdown);

export default router;

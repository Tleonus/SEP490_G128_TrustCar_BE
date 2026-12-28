/**
 * @file src/app/wishlist/router.js
 * @description Protected customer routes for Saved Cars Wishlist & Price Drop Alerts
 * (/api/v1/customer/wishlist).
 *
 * Requires an authenticated CUSTOMER account with a completed profile
 * (`verifyToken` + `requireRole(Roles.CUSTOMER)`).
 * Unauthenticated callers receive 401 TOKEN_MISSING so the frontend can
 * persist to `localStorage` and display the Signup Prompt Popup.
 */

import {
  paginationQuerySchema,
  alertsQuerySchema,
  saveCarSchema,
  syncWishlistSchema,
  toggleAlertSchema,
  carIdParamSchema,
  alertIdParamSchema,
} from './validator.js';
import { Router } from 'express';
import * as wishlistController from './controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { validate, validateQuery, validateParams } from '../../middlewares/validateMiddleware.js';
import { Roles } from '../../constants/appConstants.js';
import { WISHLIST_ERROR_CONTRACT } from '../../utils/apiResponse.js';

const router = Router();

router.use((_req, res, next) => {
  res.locals.errorContract = WISHLIST_ERROR_CONTRACT;
  next();
});

// All wishlist persistence & price-alert routes require a logged-in CUSTOMER
router.use(verifyToken, requireRole(Roles.CUSTOMER));

// ── Routes ────────────────────────────────────────────────────────────────

/**
 * @route   GET /api/v1/customer/wishlist/ids
 * @desc    Lightweight list of saved carIds + unread alerts count for badges/icons.
 */
router.get('/ids', wishlistController.getSavedCarIds);

/**
 * @route   GET /api/v1/customer/wishlist/alerts
 * @desc    Paginated list of Price Drop Alerts across the customer's saved vehicles.
 */
router.get(
  '/alerts',
  validateQuery(alertsQuerySchema),
  wishlistController.getPriceDropAlerts
);

/**
 * @route   PATCH /api/v1/customer/wishlist/alerts/read-all
 * @desc    Marks all unread Price Drop Alerts of the customer as read.
 */
router.patch('/alerts/read-all', wishlistController.markAllAlertsRead);

/**
 * @route   PATCH /api/v1/customer/wishlist/alerts/:alertId/read
 * @desc    Marks a single Price Drop Alert as read.
 */
router.patch(
  '/alerts/:alertId/read',
  validateParams(alertIdParamSchema),
  wishlistController.markAlertRead
);

/**
 * @route   POST /api/v1/customer/wishlist/sync
 * @desc    Syncs guest `localStorage` vehicle IDs into the account wishlist after signup/login.
 */
router.post(
  '/sync',
  validate(syncWishlistSchema),
  wishlistController.syncGuestWishlist
);

/**
 * @route   GET /api/v1/customer/wishlist
 * @desc    Paginated Saved Cars Wishlist with live price-drop comparisons.
 */
router.get(
  '/',
  validateQuery(paginationQuerySchema),
  wishlistController.getWishlist
);

/**
 * @route   POST /api/v1/customer/wishlist
 * @desc    Saves an AVAILABLE vehicle to the customer's wishlist.
 */
router.post(
  '/',
  validate(saveCarSchema),
  wishlistController.saveCar
);

/**
 * @route   PATCH /api/v1/customer/wishlist/:carId/alert
 * @desc    Enables or disables Price Drop Alerts for a saved vehicle.
 */
router.patch(
  '/:carId/alert',
  validateParams(carIdParamSchema),
  validate(toggleAlertSchema),
  wishlistController.togglePriceAlert
);

/**
 * @route   DELETE /api/v1/customer/wishlist/:carId
 * @desc    Removes a vehicle from the customer's wishlist.
 */
router.delete(
  '/:carId',
  validateParams(carIdParamSchema),
  wishlistController.removeCar
);

export default router;


/**
 * @file src/app/wishlist/public.router.js
 * @description Public read-only endpoints supporting Guest `localStorage` wishlist mode.
 * Guests can save vehicles locally in browser `localStorage` (with a Signup Prompt Popup)
 * and preview up-to-date public vehicle cards here without writing to the database.
 */

import { guestPreviewQuerySchema } from './public.validator.js';
import { Router } from 'express';
import * as wishlistController from './controller.js';
import { validateQuery } from '../../middlewares/validateMiddleware.js';
import { WISHLIST_ERROR_CONTRACT } from '../../utils/apiResponse.js';

const router = Router();

router.use((_req, res, next) => {
  res.locals.errorContract = WISHLIST_ERROR_CONTRACT;
  next();
});

/**
 * @route   GET /api/v1/public/wishlist/preview?ids=a,b,c
 * @access  Public (no authentication required)
 * @desc    Returns live public vehicle cards for guest localStorage IDs + signup prompt metadata.
 */
router.get(
  '/preview',
  validateQuery(guestPreviewQuerySchema),
  wishlistController.previewGuestWishlist
);

export default router;


/**
 * @file public_wishlist/validator.js
 * @description Request validation schemas (Joi) of the public_wishlist module.
 */

import Joi from 'joi';

const MAX_GUEST_PREVIEW_IDS = 50;

const MAX_IDS_QUERY_LENGTH = 1500;

const OBJECT_ID_REGEX = /^[0-9a-f]{24}$/;

const parseGuestPreviewIds = (value, helpers) => {
  if (!value || !value.trim()) return [];

  const parts = value.split(',').map((part) => part.trim().toLowerCase());
  if (!parts.every((part) => OBJECT_ID_REGEX.test(part))) {
    return helpers.error('guestWishlist.invalidId');
  }

  const uniqueIds = [...new Set(parts)];
  if (uniqueIds.length > MAX_GUEST_PREVIEW_IDS) {
    return helpers.error('guestWishlist.maxCount');
  }
  return uniqueIds;
};

export const guestPreviewQuerySchema = Joi.object({
  ids: Joi.string()
    .allow('')
    .max(MAX_IDS_QUERY_LENGTH)
    .default('')
    .custom(parseGuestPreviewIds)
    .messages({
      'string.base':             'ids must be a comma-separated string of vehicle IDs.',
      'string.max':              `ids must not exceed ${MAX_IDS_QUERY_LENGTH} characters.`,
      'guestWishlist.invalidId': 'Each id must be a valid 24-character hexadecimal vehicle ID.',
      'guestWishlist.maxCount':  `Cannot preview more than ${MAX_GUEST_PREVIEW_IDS} vehicles at once.`,
    }),
});

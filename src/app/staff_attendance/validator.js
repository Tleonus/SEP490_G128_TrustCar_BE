/**
 * @file staff_attendance/validator.js
 * @description Request validation schemas (Joi) of the staff_attendance module.
 */

import Joi from 'joi';

const objectId = Joi.string().pattern(/^[0-9a-fA-F]{24}$/).lowercase().required();

const dateKey = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required();

export const dayQuery = Joi.object({ date: dateKey });

export const markParams = Joi.object({ date: dateKey, staffId: objectId });

export const markBody = Joi.object({ present: Joi.boolean().strict().required() });

export const keeperParams = Joi.object({ staffId: objectId });

export const keeperBody = Joi.object({ enabled: Joi.boolean().strict().required() });

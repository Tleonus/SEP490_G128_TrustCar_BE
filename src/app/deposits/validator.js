/**
 * @file deposits/validator.js
 * @description Request validation schemas (Joi) of the deposits module.
 */

import Joi from 'joi';
import { DepositStatus, DepositPaymentStatus, PaymentProvider } from '../../constants/depositConstants.js';

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

const CAR_KEY = /^([0-9a-fA-F]{24}|[A-Za-z0-9-]{3,40})$/;

const statusList = Object.values(DepositStatus);

const paymentStatusList = Object.values(DepositPaymentStatus);

// ── DTO Schemas ────────────────────────────────────────────────────────────

export const createDepositSchema = Joi.object({
  carId: Joi.string().trim().pattern(CAR_KEY).required().messages({
    'any.required': 'carId is required.',
    'string.empty': 'carId is required.',
    'string.pattern.base': 'carId must be a vehicle ObjectId or vehicle code.',
  }),
  depositAmount: Joi.number().integer().positive().max(1e12).required().messages({
    'any.required': 'depositAmount is required.',
    'number.base': 'depositAmount must be a number (VND).',
    'number.integer': 'depositAmount must be an integer amount of VND.',
    'number.positive': 'depositAmount must be greater than 0.',
  }),
  // Accepted for the Jira contract only; the service rejects it unless it equals the JWT user.
  userId: Joi.string().pattern(OBJECT_ID).messages({
    'string.pattern.base': 'userId must be a valid 24-character MongoDB ObjectId.',
  }),
  // KAN-99: choose gateway at deposit creation time; default MANUAL keeps legacy flow.
  paymentProvider: Joi.string().valid(...Object.values(PaymentProvider)).default(PaymentProvider.MANUAL),
});

export const cancelSchema = Joi.object({
  reason: Joi.string().trim().max(500).allow('', null),
});

export const paymentSchema = Joi.object({
  paymentReference: Joi.string().trim().max(100).allow('', null),
  note: Joi.string().trim().max(500).allow('', null),
});

/** @ears .sdd/features/car-purchase/SPEC.md#REQ-037 */
export const confirmPaymentSchema = paymentSchema.keys({
  paymentReference: Joi.string().trim().max(100).required().messages({
    'any.required': 'Vui lòng nhập mã giao dịch hoặc số phiếu thu.',
    'string.empty': 'Vui lòng nhập mã giao dịch hoặc số phiếu thu.',
    'string.base': 'Vui lòng nhập mã giao dịch hoặc số phiếu thu.',
  }),
});

export const refundSchema = Joi.object({
  refundAmount: Joi.number().integer().min(0).max(1e12).required(),
  refundReference: Joi.string().trim().max(100).allow('', null),
  note: Joi.string().trim().max(500).allow('', null),
});

export const idParamSchema = Joi.object({
  id: Joi.string().pattern(OBJECT_ID).required().messages({
    'string.pattern.base': 'id must be a valid 24-character MongoDB ObjectId.',
  }),
});

export const carKeyParamSchema = Joi.object({
  carKey: Joi.string().pattern(CAR_KEY).required(),
});

export const myListQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(50).default(10),
  status: Joi.string().valid(...statusList),
  paymentStatus: Joi.string().valid(...paymentStatusList),
});

export const staffListQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
  status: Joi.string().valid(...statusList),
  paymentStatus: Joi.string().valid(...paymentStatusList),
  carId: Joi.string().pattern(OBJECT_ID),
  userId: Joi.string().pattern(OBJECT_ID),
  depositCode: Joi.string().trim().max(30),
  activeOnly: Joi.boolean().default(false),
  reviewRequired: Joi.boolean().default(false),
});

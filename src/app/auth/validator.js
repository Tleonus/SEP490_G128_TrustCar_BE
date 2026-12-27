/**
 * @file auth/validator.js
 * @description Request validation schemas (Joi) of the auth module.
 */

import Joi from 'joi';
import { joiPassword } from '../../utils/validators.js';

export const loginSchema = Joi.object({
  email:    Joi.string().email().lowercase().required().messages({
    'string.email': 'Please provide a valid email address.',
    'any.required': 'Email is required.',
  }),
  password: Joi.string().required().messages({
    'any.required': 'Password is required.',
  }),
});

export const refreshSchema = Joi.object({
  refreshToken: Joi.string().required().messages({
    'any.required': 'Refresh token is required.',
  }),
});

export const changePasswordSchema = Joi.object({
  currentPassword: Joi.string().required().messages({
    'any.required': 'Current password is required.',
  }),
  newPassword: joiPassword().required(),
  confirmPassword: Joi.string()
    .valid(Joi.ref('newPassword'))
    .required()
    .messages({
      'any.only':    'Confirm password must match new password.',
      'any.required': 'Confirm password is required.',
    }),
});

export const forgotPasswordSchema = Joi.object({
  email: Joi.string().email().lowercase().required(),
});

export const resetPasswordSchema = Joi.object({
  token:           Joi.string().required(),
  newPassword:     joiPassword().required(),
  confirmPassword: Joi.string().valid(Joi.ref('newPassword')).required().messages({
    'any.only': 'Confirm password must match new password.',
  }),
});

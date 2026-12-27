/**
 * @file registration/validator.js
 * @description Request validation schemas (Joi) of the registration module.
 */

import Joi from 'joi';
import { joiPassword, joiPhone } from '../../utils/validators.js';

export const registerSchema = Joi.object({
  email:           Joi.string().email().lowercase().required(),
  password:        joiPassword().required(),
  confirmPassword: Joi.string().valid(Joi.ref('password')).required().messages({
    'any.only': 'Confirm password must match password.',
  }),
  fullName:        Joi.string().trim().min(2).max(100).required(),
  phone:           joiPhone().required(),
});

export const googleSignInSchema = Joi.object({
  idToken: Joi.string().max(4096).required(),
});

export const completeProfileSchema = Joi.object({
  fullName:        Joi.string().trim().min(2).max(100),
  phone:           joiPhone(),
  password:        joiPassword(),
  confirmPassword: Joi.string().valid(Joi.ref('password')).messages({
    'any.only': 'Confirm password must match password.',
  }),
})
  .or('fullName', 'phone', 'password')
  .with('password', 'confirmPassword')
  .with('confirmPassword', 'password');

import Joi from 'joi';
import { joiPassword, joiPhone } from '../../utils/validators.js';

// ── DTO Schemas ────────────────────────────────────────────────────────────

const loginSchema = Joi.object({
  email:    Joi.string().email().lowercase().required().messages({
    'string.email': 'Please provide a valid email address.',
    'any.required': 'Email is required.',
  }),
  password: Joi.string().required().messages({
    'any.required': 'Password is required.',
  }),
});

const refreshSchema = Joi.object({
  refreshToken: Joi.string().required().messages({
    'any.required': 'Refresh token is required.',
  }),
});

const changePasswordSchema = Joi.object({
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

const forgotPasswordSchema = Joi.object({
  email: Joi.string().email().lowercase().required(),
});

const resetPasswordSchema = Joi.object({
  token:           Joi.string().required(),
  newPassword:     joiPassword().required(),
  confirmPassword: Joi.string().valid(Joi.ref('newPassword')).required().messages({
    'any.only': 'Confirm password must match new password.',
  }),
});

const registerSchema = Joi.object({
  email:           Joi.string().email().lowercase().required(),
  password:        joiPassword().required(),
  confirmPassword: Joi.string().valid(Joi.ref('password')).required().messages({
    'any.only': 'Confirm password must match password.',
  }),
  fullName:        Joi.string().trim().min(2).max(100).required(),
  phone:           joiPhone().required(),
});

const googleSignInSchema = Joi.object({
  idToken: Joi.string().max(4096).required(),
});

const completeProfileSchema = Joi.object({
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

export {
  loginSchema,
  refreshSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  registerSchema,
  googleSignInSchema,
  completeProfileSchema,
};

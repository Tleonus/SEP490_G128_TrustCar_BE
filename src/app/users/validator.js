import Joi from 'joi';
import { joiPassword, joiPhone } from '../../utils/validators.js';
import { Roles, StaffRoles } from '../../constants/appConstants.js';

// ── DTO Schemas ────────────────────────────────────────────────────────────

const createUserSchema = Joi.object({
  fullName: Joi.string().trim().min(2).max(100).required().messages({
    'any.required': 'Full name is required.',
  }),
  email: Joi.string().email().lowercase().required().messages({
    'any.required': 'Email is required.',
  }),
  password: joiPassword().required(),
  roleName: Joi.string()
    .valid(...StaffRoles)
    .default(Roles.SALES_STAFF)
    .messages({
      'any.only': `Role must be one of: ${StaffRoles.join(', ')}`,
    }),
  phone: joiPhone().optional(),
});

const updateUserSchema = Joi.object({
  fullName: Joi.string().trim().min(2).max(100),
  phone:    joiPhone().optional(),
  roleName: Joi.string().valid(...StaffRoles).optional(),
  // Required (checked in the service) when the change removes the ADMIN role.
  reason:   Joi.string().trim().max(200).allow('', null).optional(),
}).min(1).messages({
  'object.min': 'At least one field must be provided for update.',
});

const listUsersQuerySchema = Joi.object({
  page:     Joi.number().integer().min(1).default(1),
  limit:    Joi.number().integer().min(1).max(100).default(20),
  roleName: Joi.string().valid(...Object.values(Roles)).optional(),
  // KAN-94: comma-separated list — matches users holding ANY of these roles.
  roles:    Joi.string().trim().max(200).optional(),
  isActive: Joi.boolean().optional(),
  search:   Joi.string().trim().max(100).optional(),
});

// KAN-93: replace the full role set of a staff user.
const updateUserRolesSchema = Joi.object({
  roleIds: Joi.array()
    .items(Joi.string().hex().length(24))
    .min(1)
    .required()
    .messages({
      'array.min':     'At least one role is required.',
      'any.required':  'roleIds is required.',
      'string.hex':    'Each role id must be a valid ObjectId.',
    }),
  // Required (checked in the service) when the change removes the ADMIN role.
  reason: Joi.string().trim().max(200).allow('', null).optional(),
});

// KAN-101 — admin-driven account actions.
// `reason` is optional for reset/unlock (soft audit metadata) but required for
// lock, so support can tell later why someone was blocked.
const reasonField = Joi.string().trim().max(200);

const resetPasswordSchema = Joi.object({ reason: reasonField.optional() });

const lockUserSchema      = Joi.object({ reason: reasonField.required().messages({
  'any.required': 'Vui lòng ghi rõ lý do khoá tài khoản.',
  'string.empty': 'Vui lòng ghi rõ lý do khoá tài khoản.',
}) });

const unlockUserSchema    = Joi.object({ reason: reasonField.optional() });

export {
  createUserSchema,
  updateUserSchema,
  listUsersQuerySchema,
  updateUserRolesSchema,
  resetPasswordSchema,
  lockUserSchema,
  unlockUserSchema,
};

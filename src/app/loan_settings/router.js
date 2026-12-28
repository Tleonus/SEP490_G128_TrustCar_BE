/**
 * @file src/app/loan_settings/router.js
 * @description Loan calculator configuration (KAN-63).
 *
 *   GET /api/v1/settings/loan → public read (defaults until an admin saves)
 *   PUT /api/v1/settings/loan → ADMIN only (scalar fields + bank list)
 *
 * Schema: src/app/loan_settings/validator.js. Defaults: src/app/loan_settings/config.js.
 */

import { Router } from 'express';
import * as controller from './controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireAdmin } from '../../middlewares/roleMiddleware.js';
import { validate } from '../../middlewares/validateMiddleware.js';
import { updateLoanSettingsSchema } from './validator.js';

const router = Router();

router.get('/loan', controller.getLoanSettings);
router.put('/loan', verifyToken, requireAdmin, validate(updateLoanSettingsSchema), controller.updateLoanSettings);

export default router;

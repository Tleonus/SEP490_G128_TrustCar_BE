/**
 * @file leads/router.js
 * @description Staff-facing lead pipeline (/api/v1/leads).
 *
 * The public POST /api/v1/leads lives in leadPublicRoutes.js so its rate
 * limiter does not throttle these reads.
 *
 * Ref: KAN-48
 */

import { Router } from 'express';
import * as leadController from './controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { validate, validateQuery } from '../../middlewares/validateMiddleware.js';
import { Roles } from '../../constants/appConstants.js';
import {
  listLeadsQuerySchema,
  addNoteSchema,
  hotLeadsQuerySchema,
} from './validator.js';

const router = Router();

const LEAD_READERS = [Roles.MANAGER, Roles.SALES_STAFF];

router.use(verifyToken, requireRole(...LEAD_READERS));

/**
 * @route   GET /api/v1/leads/hot (KAN-97) — MUST be declared before `/:id`
 * @access  MANAGER, SALES_STAFF
 */
router.get('/hot', validateQuery(hotLeadsQuerySchema), leadController.listHotLeads);

/**
 * @route   GET /api/v1/leads
 * @access  MANAGER, SALES_STAFF
 */
router.get('/', validateQuery(listLeadsQuerySchema), leadController.listLeads);

/**
 * @route   GET /api/v1/leads/:id
 * @access  MANAGER, SALES_STAFF
 * @param   id - Lead ObjectId or leadCode (LD-NNNN)
 */
router.get('/:id', leadController.getLead);

/**
 * @route   POST /api/v1/leads/:id/notes
 * @access  MANAGER, SALES_STAFF
 */
router.post('/:id/notes', validate(addNoteSchema), leadController.addNote);

export default router;

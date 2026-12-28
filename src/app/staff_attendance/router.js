/**
 * @file src/app/staff_attendance/router.js
 * @description Staff attendance routes (/api/v1/staff-attendance). Reading and marking: ADMIN,
 * or a staff account an ADMIN allowed (`canTakeAttendance`). Granting that permission: ADMIN.
 */

import {
  dayQuery,
  markParams,
  markBody,
  keeperParams,
  keeperBody,
} from './validator.js';
import { Router } from 'express';
import * as controller from './controller.js';
import { verifyToken } from '../../middlewares/authMiddleware.js';
import { requireRole } from '../../middlewares/roleMiddleware.js';
import { validateParams } from '../../middlewares/validateMiddleware.js';
import { Roles } from '../../constants/appConstants.js';
import { SystemMessages as MSG } from '../../constants/systemMessages.js';
import { AppError } from '../../utils/apiResponse.js';
import { canTakeAttendance } from './service.js';
import { validateBodyStrict, validateQueryStrict } from '../appointments/validator.js';

/** ADMIN, or a staff account allowed to take attendance. */
const requireAttendanceAccess = (req, _res, next) => {
  const isAdmin = (req.userRoleNames ?? []).includes(Roles.ADMIN);
  if (canTakeAttendance({ isAdmin, user: req.user })) return next();
  return next(new AppError(MSG.MSG94.message, MSG.MSG94.httpStatus, MSG.MSG94.code));
};

const router = Router();
router.use(verifyToken);

/** @route GET /staff-attendance?date=YYYY-MM-DD */
router.get('/', requireAttendanceAccess, validateQueryStrict(dayQuery), controller.getDay);

/** @route PATCH /staff-attendance/keepers/:staffId  { enabled } — ADMIN (before /:date/:staffId) */
router.patch('/keepers/:staffId', requireRole(Roles.ADMIN), validateParams(keeperParams), validateBodyStrict(keeperBody), controller.keeper);

/** @route PUT /staff-attendance/:date/:staffId  { present } */
router.put('/:date/:staffId', requireAttendanceAccess, validateParams(markParams), validateBodyStrict(markBody), controller.mark);

export default router;

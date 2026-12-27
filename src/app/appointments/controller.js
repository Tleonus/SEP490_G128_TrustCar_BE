/**
 * @file appointments/controller.js
 * @description Staff test-drive appointment controller (MANAGER / SALES_STAFF).
 * Contains ZERO business logic; delegates to appointmentStaffService.
 *
 * Routes handled (/api/v1/appointments):
 * - GET   /             → list
 * - GET   /:id          → getOne
 * - PATCH /:id/status   → changeStatus
 * - PATCH /:id/reschedule → reschedule
 * - GET   /slots        → slots
 * - GET   /customers    → customers
 * - POST  /             → createForCustomer
 * - GET   /:id/assignees → assignees
 * - PATCH /:id/assignee  → reassign
 *
 * Ref: .sdd/features/test-drive-booking/SPEC.md (REQ-018…021)
 */

import { listVisits, getVisit, changeVisitStatus } from './service.js';
import { rescheduleVisitAsStaff } from '../../helpers/appointments/appointmentRescheduleService.js';
import { getStaffSlots } from '../../helpers/appointments/appointmentStaffSlotService.js';
import { searchCustomersForStaff, createVisitForCustomer } from '../../helpers/appointments/appointmentStaffBookingService.js';
import { listAssigneeOptions, reassignVisit } from '../../helpers/appointments/appointmentAssigneeService.js';
import { visitViewerOf } from '../../helpers/appointments/appointmentVisitRules.js';
import { sendSuccess, sendPaginated } from '../../utils/apiResponse.js';

export const list = async (req, res, next) => {
  try {
    const { visits, pagination } = await listVisits({ query: req.query, userId: req.userId, viewerId: visitViewerOf(req), ipAddress: req.ip });
    return sendPaginated(res, 'Visits retrieved successfully.', visits, pagination);
  } catch (error) {
    return next(error);
  }
};

export const getOne = async (req, res, next) => {
  try {
    const visit = await getVisit({ id: req.params.id });
    return sendSuccess(res, 200, 'Visit retrieved successfully.', { visit });
  } catch (error) {
    return next(error);
  }
};

export const changeStatus = async (req, res, next) => {
  try {
    const { status, reason, reasonCode, outcome } = req.body;
    const visit = await changeVisitStatus({
      id: req.params.id, userId: req.userId, status, reason, reasonCode, outcome, ipAddress: req.ip,
    });
    return sendSuccess(res, 200, 'Visit status updated successfully.', { visit });
  } catch (error) {
    return next(error);
  }
};

export const reschedule = async (req, res, next) => {
  try {
    const { visit, previousVisitCode } = await rescheduleVisitAsStaff({
      id: req.params.id, userId: req.userId, scheduledAt: req.body.scheduledAt, ipAddress: req.ip,
    });
    return sendSuccess(res, 200, 'Visit rescheduled successfully.', { visit, previousVisitCode });
  } catch (error) {
    return next(error);
  }
};

export const slots = async (req, res, next) => {
  try {
    const { from, to, carIds, excludeVisitId } = req.query;
    const data = await getStaffSlots({ from, to, carIds, excludeVisitId, viewerId: visitViewerOf(req) });
    return sendSuccess(res, 200, 'Visit slots retrieved successfully.', data);
  } catch (error) {
    return next(error);
  }
};

export const customers = async (req, res, next) => {
  try {
    const data = await searchCustomersForStaff({ q: req.query.q });
    return sendSuccess(res, 200, 'Customers retrieved successfully.', data);
  } catch (error) {
    return next(error);
  }
};

export const createForCustomer = async (req, res, next) => {
  try {
    const { customerId, carIds, scheduledAt, notes } = req.body;
    const visit = await createVisitForCustomer({
      userId: req.userId, customerId, carIds, scheduledAt, notes, ipAddress: req.ip,
    });
    return sendSuccess(res, 201, 'Test-drive visit booked successfully.', { visit });
  } catch (error) {
    return next(error);
  }
};

export const assignees = async (req, res, next) => {
  try {
    const data = await listAssigneeOptions({ id: req.params.id });
    return sendSuccess(res, 200, 'Staff options retrieved successfully.', data);
  } catch (error) {
    return next(error);
  }
};

export const reassign = async (req, res, next) => {
  try {
    await reassignVisit({ id: req.params.id, staffId: req.body.staffId, userId: req.userId, ipAddress: req.ip });
    const visit = await getVisit({ id: req.params.id });
    return sendSuccess(res, 200, 'Visit staff updated successfully.', { visit });
  } catch (error) {
    return next(error);
  }
};

export default { list, getOne, changeStatus, reschedule, slots, customers, createForCustomer, assignees, reassign };

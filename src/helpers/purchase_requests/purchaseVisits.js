/**
 * @file helpers/purchase_requests/purchaseVisits.js
 * @description The showroom visit of a purchase request. Slots, places, staff and limits are the
 * rules of the appointment module; nothing is decided again here.
 */

import Appointment from '../../app/appointments/model.js';
import { AppointmentStatus, AppointmentType } from '../../constants/appConstants.js';
import { OPEN_STATUSES } from '../../constants/appointmentRules.js';
import { logAppointmentEvents, logStatusChanges } from '../appointments/appointmentAudit.js';
import { bookRows } from '../appointments/appointmentBookingService.js';
import { findCustomerOpen } from '../appointments/appointmentQueries.js';
import { assertCarsSellable } from '../appointments/appointmentReconcileService.js';
import { assertBookableTime, assertStaffBookableTime } from '../appointments/appointmentSlotRules.js';
import { purchaseError } from './domain/status.js';

const { PENDING, CONFIRMED } = AppointmentStatus;
const confirmedBy = (userId, now) => ({ status: CONFIRMED, confirmedBy: userId, confirmedAt: now });

export const purchaseVisits = {
  /** @ears .sdd/features/car-purchase/SPEC.md#REQ-003 */
  async findOpen(customerId, carId, now) {
    const rows = await findCustomerOpen(customerId, now);
    return rows.find(row => String(row.car) === String(carId) && row.type === AppointmentType.TEST_DRIVE) ?? null;
  },

  /**
   * `after(session, row)` runs in the booking's transaction.
   * @ears .sdd/features/car-purchase/SPEC.md#REQ-001
   * @ears .sdd/features/car-purchase/SPEC.md#REQ-002
   */
  async book({ userId, customerId, carId, scheduledAt, notes, byStaff, now, after }) {
    const { written } = await bookRows({ userId, customerId, carIds: [String(carId)], scheduledAt, notes, now }, {
      assertTime: byStaff ? assertStaffBookableTime : assertBookableTime,
      extra: byStaff ? confirmedBy(userId, now) : {}, preferStaff: byStaff ? userId : null,
      after: (session, [row]) => after(session, row),
    });
    await logAppointmentEvents(written, { status: PENDING, userId })
      .catch(error => console.error('Appointment audit log failed:', error.message));
    return written[0];
  },

  /** Takes the open visit into the transaction, so nobody can close it in between. */
  async hold(session, row, { staffId = null, now }) {
    const confirms = staffId && row.status === PENDING;
    const held = await Appointment.findOneAndUpdate(
      { _id: row._id, status: { $in: OPEN_STATUSES }, isActive: true },
      { $set: { updatedAt: now, ...(confirms ? { ...confirmedBy(staffId, now), updatedBy: staffId } : {}) } },
      { new: true, session },
    ).lean();
    if (!held) throw purchaseError('PURCHASE_STATE_CONFLICT');
    return held;
  },

  /**
   * Confirms every open car of the visit, as the appointment screen does. A visit nobody handles
   * goes to the person who confirms it.
   * @ears .sdd/features/car-purchase/SPEC.md#REQ-008
   * @ears .sdd/features/car-purchase/SPEC.md#REQ-009
   */
  async confirm(session, appointmentId, { staffId, now }) {
    const own = await Appointment.findOne({ _id: appointmentId, status: { $in: OPEN_STATUSES }, isActive: true }).session(session).lean();
    if (!own) throw purchaseError('PURCHASE_STATE_CONFLICT');
    if (new Date(own.scheduledAt) <= now) throw purchaseError('PURCHASE_VISIT_PASSED');
    const visit = { customer: own.customer, scheduledAt: own.scheduledAt, status: { $in: OPEN_STATUSES }, isActive: true };
    const rows = await Appointment.find(visit).session(session).lean();
    const waiting = rows.filter(row => row.status === PENDING);
    await Appointment.updateMany({ _id: { $in: waiting.map(row => row._id) } }, { $set: { ...confirmedBy(staffId, now), updatedBy: staffId } }, { session });
    const assignedTo = own.assignedTo ?? staffId;
    if (!own.assignedTo) await Appointment.updateMany({ _id: { $in: rows.map(row => row._id) } }, { $set: { assignedTo } }, { session });
    return { assignedTo: String(assignedTo), confirmed: waiting };
  },

  logConfirmed: (rows, userId) => logStatusChanges(rows.map(row => ({ appointment: row, from: row.status })), { status: CONFIRMED, userId }),
  logCancelled: (row, userId) => logStatusChanges([{ appointment: row, from: row.status }], { status: AppointmentStatus.CANCELLED, userId }),

  /** Refuses, after cancelling the visit, when the car is no longer for sale. */
  assertCarForSale: (carId, customerId, userId) => assertCarsSellable([carId], { customerId, userId }),
};

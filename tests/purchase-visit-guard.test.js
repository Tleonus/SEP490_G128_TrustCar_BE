/**
 * @file purchase-visit-guard.test.js
 * @description A deposit never costs the customer who paid it their own visit; others lose
 * theirs only once the deposit is paid.
 *
 * Ref: .sdd/features/car-purchase/SPEC.md (REQ-022, REQ-023, AC-05)
 */

import { jest } from '@jest/globals';
import { setupAppointmentFakes } from './helpers/fakeAppointmentModels.js';
import {
  assertCarsSellable, reconcileCars, reconcileOpenAppointments,
} from '../src/helpers/appointments/appointmentReconcileService.js';
import { awaitPendingMail } from '../src/helpers/appointments/appointmentMailService.js';
import { default as ActivityLog } from '../src/app/activity_logs/model.js';

const fakes = await setupAppointmentFakes();
jest.spyOn(ActivityLog, 'log').mockResolvedValue(undefined);

const NOW = new Date('2026-11-01T03:00:00Z');
const SLOT = new Date('2026-11-10T03:00:00Z');
const OTHER = new Date('2026-11-11T03:00:00Z');
let car;
let buyer;
let other;
let mine;
let theirs;

beforeEach(() => {
  fakes.reset();
  car = fakes.addCar({ status: 'RESERVED' });
  buyer = fakes.addCustomer({ email: 'buyer@example.com' });
  other = fakes.addCustomer({ email: 'other@example.com' });
  mine = fakes.addAppointment({ customer: buyer._id, car: car._id, scheduledAt: SLOT });
  theirs = fakes.addAppointment({ customer: other._id, car: car._id, scheduledAt: OTHER });
});
const hold = (extra = {}) => fakes.addDeposit({ carId: car._id, customerId: buyer._id, ...extra });

describe('staff open the visit list while a deposit holds the car', () => {
  it('a paid deposit keeps the visit of its customer and cancels the others with an e-mail', async () => {
    hold();
    expect(await reconcileOpenAppointments({ now: NOW })).toBe(1);
    await awaitPendingMail();
    expect([mine.status, theirs.status]).toEqual(['PENDING', 'CANCELLED']);
    expect(fakes.mail.sent.map(({ to }) => to)).toEqual(['other@example.com']);
  });

  it('an unpaid deposit cancels nobody', async () => {
    hold({ status: 'PENDING_PAYMENT' });
    expect(await reconcileOpenAppointments({ now: NOW })).toBe(0);
    expect([mine.status, theirs.status]).toEqual(['PENDING', 'PENDING']);
  });

  it('a car reserved by hand still cancels every visit', async () => {
    expect(await reconcileOpenAppointments({ now: NOW })).toBe(2);
  });

  it('the buyer keeps the visit when the full payment sold the car', async () => {
    Object.assign(car, { status: 'SOLD' });
    hold({ status: 'COMPLETED', holdActive: false });
    expect(await reconcileCars({ carIds: [car._id] })).toBe(1);
    expect([mine.status, theirs.status]).toEqual(['PENDING', 'CANCELLED']);
  });
});

describe('confirming or moving a visit', () => {
  it('is allowed for the customer whose deposit holds the car', async () => {
    hold();
    const cars = await assertCarsSellable([car._id], { customerId: buyer._id });
    expect(cars.map(({ _id }) => String(_id))).toEqual([String(car._id)]);
    expect(mine.status).toBe('PENDING');
  });

  it('is refused for somebody else, without cancelling while the deposit is unpaid', async () => {
    hold({ status: 'PENDING_PAYMENT' });
    await expect(assertCarsSellable([car._id], { customerId: other._id })).rejects.toMatchObject({ code: 'APPOINTMENT_CAR_UNAVAILABLE' });
    expect(theirs.status).toBe('PENDING');
  });

  it('is refused for a removed car even with a deposit', async () => {
    hold();
    car.isActive = false;
    await expect(assertCarsSellable([car._id], { customerId: buyer._id })).rejects.toMatchObject({ code: 'APPOINTMENT_CAR_UNAVAILABLE' });
  });
});

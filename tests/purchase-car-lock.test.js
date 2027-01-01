/**
 * @file purchase-car-lock.test.js
 * @description A car held by a deposit cannot be moved by another screen, and a hold whose car
 * did change never becomes "fully paid" by itself.
 *
 * Ref: .sdd/features/car-purchase/SPEC.md (REQ-029, REQ-030, AC-06)
 */

import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import { setupAppointmentFakes } from './helpers/fakeAppointmentModels.js';
import { updateCarStatus, softDeleteCar } from '../src/app/cars/service.js';
import { reconcileHolds } from '../src/app/deposits/service.js';
import { default as Car } from '../src/app/cars/model.js';
import { default as Deposit } from '../src/app/deposits/model.js';
import { default as ActivityLog } from '../src/app/activity_logs/model.js';

const fakes = await setupAppointmentFakes();
jest.spyOn(ActivityLog, 'log').mockResolvedValue(undefined);

const userId = new mongoose.Types.ObjectId();
let car;

beforeEach(() => {
  fakes.reset();
  car = fakes.addCar({ status: 'RESERVED', statusChangedAt: new Date('2026-12-01T00:00:00Z') });
  car.save = jest.fn().mockResolvedValue(undefined);
  jest.spyOn(Car, 'findOne').mockImplementation(async () => car);
});

describe('changing a car outside the deposit flow (REQ-029)', () => {
  it.each(['SOLD', 'AVAILABLE'])('refuses RESERVED → %s while a deposit holds the car', async (targetStatus) => {
    fakes.addDeposit({ carId: car._id });
    await expect(updateCarStatus({ carId: car._id, targetStatus, userId }))
      .rejects.toMatchObject({ statusCode: 409, code: 'CAR_HELD_BY_DEPOSIT' });
    expect(car.status).toBe('RESERVED');
    expect(car.save).not.toHaveBeenCalled();
  });

  it('refuses to remove the car as well', async () => {
    fakes.addDeposit({ carId: car._id });
    await expect(softDeleteCar({ carId: car._id, userId })).rejects.toMatchObject({ code: 'CAR_HELD_BY_DEPOSIT' });
    expect(car.isActive).toBe(true);
  });

  it('still sells a car that staff reserved by hand', async () => {
    fakes.addDeposit({ carId: car._id, holdActive: false, status: 'CANCELLED' });
    expect((await updateCarStatus({ carId: car._id, targetStatus: 'SOLD', userId })).status).toBe('SOLD');
  });

  it('refuses when a deposit took the car between reading and saving it', async () => {
    car.save = jest.fn().mockRejectedValue(Object.assign(new Error('No document found'), { name: 'DocumentNotFoundError' }));
    await expect(updateCarStatus({ carId: car._id, targetStatus: 'SOLD', userId }))
      .rejects.toMatchObject({ statusCode: 409, code: 'CAR_HELD_BY_DEPOSIT' });
    expect(car.$where).toEqual({ status: 'RESERVED', statusChangedAt: new Date('2026-12-01T00:00:00Z') });
  });
});

describe('a hold whose car changed anyway (REQ-030)', () => {
  const lean = (value) => ({ lean: async () => value });

  it.each(['SOLD', 'DELISTED'])('a paid hold on a %s car waits for a refund and is flagged', async (status) => {
    const hold = {
      _id: 'dep-1', carId: car._id, status: 'DEPOSIT_PAID', paymentStatus: 'DEPOSIT_PAID', holdActive: true,
      carStatusChangedAt: new Date('2026-11-30T00:00:00Z'), depositCode: 'DC-1',
    };
    jest.spyOn(Deposit, 'find').mockImplementation((filter) => ({
      limit: () => lean(filter.holdActive ? [hold] : []),
    }));
    jest.spyOn(Car, 'findById').mockReturnValue(lean({ ...car, status }));
    const update = jest.spyOn(Deposit, 'findOneAndUpdate').mockImplementation((_filter, change) => lean({ ...hold, ...change.$set }));

    expect(await reconcileHolds()).toEqual({ closed: 1 });
    expect(update.mock.calls[0][1].$set).toMatchObject({
      status: 'CANCELLED', paymentStatus: 'REFUND_PENDING', reviewRequired: true, holdActive: false,
    });
  });
});

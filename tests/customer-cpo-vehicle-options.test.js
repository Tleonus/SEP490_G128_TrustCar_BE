import express from 'express';
import request from 'supertest';
import { describe, expect, jest, test } from '@jest/globals';
import { createCustomerValuationRouter } from '../src/app/customer_valuations/router.js';
import { createVehicleOptionsRepository, MAX_VEHICLE_OPTIONS } from '../src/repositories/customer_cpo/vehicleOptionsRepository.js';

function fakeCars(rows) {
  const query = { option: jest.fn(() => query), exec: async () => rows.map(_id => ({ _id })) };
  return { query, aggregate: jest.fn(() => query) };
}
const car = (change = {}) => ({ make: 'KIA', model: 'Seltos', variant: '1.4 Luxury', year: 2021, fuelType: 'GASOLINE', ...change });

describe('Cars offered as choices in the self-assessment form', () => {
  test('reads only cars on public sale, and only their names', async () => {
    const cars = fakeCars([car()]);
    expect(await createVehicleOptionsRepository({ cars }).list())
      .toEqual([{ make: 'KIA', model: 'Seltos', variant: '1.4 Luxury', year: 2021, vehicleType: 'GASOLINE' }]);
    const [match, group, , limit] = cars.aggregate.mock.calls[0][0];
    expect(match).toEqual({ $match: { status: 'AVAILABLE', isActive: true } });
    expect(Object.keys(group.$group._id)).toEqual(['make', 'model', 'variant', 'year', 'fuelType']);
    expect(limit).toEqual({ $limit: MAX_VEHICLE_OPTIONS });
    expect(MAX_VEHICLE_OPTIONS).toBe(500);
    expect(cars.query.option).toHaveBeenCalledWith({ maxTimeMS: 2000 });
  });

  test('removes repeats that differ only in spacing or case, and rows without a name', async () => {
    const cars = fakeCars([car(), car({ model: ' seltos ' }), car({ model: ' ' }), car({ year: null }),
      car({ variant: '', fuelType: 'LPG' })]);
    const list = await createVehicleOptionsRepository({ cars }).list();
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({ variant: null, vehicleType: null });
  });

  function api(application, auth = (_req, _res, next) => next()) {
    const app = express();
    const signIn = (req, _res, next) => { Object.assign(req, { userId: 'u1', user: { customer: 'c1' } }); next(); };
    app.use('/assessments', createCustomerValuationRouter({ auth: [signIn, auth], getApplication: () => application, upload: signIn }));
    return request(app);
  }

  test('is served to a customer, not read as an assessment id', async () => {
    const application = { listVehicleOptions: async () => [{ make: 'KIA' }], getAssessment: jest.fn() };
    const response = await api(application).get('/assessments/vehicle-options');
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ items: [{ make: 'KIA' }] });
    expect(application.getAssessment).not.toHaveBeenCalled();
  });

  test('stays behind the customer check, and fails alone when stock cannot be read', async () => {
    const refuse = (_req, _res, next) => next(Object.assign(new Error('no'), { statusCode: 403 }));
    expect((await api({ listVehicleOptions: async () => [] }, refuse).get('/assessments/vehicle-options')).status).toBe(403);
    const broken = { listVehicleOptions: async () => { throw new Error('db'); }, getTemplate: async () => ({ fields: [] }) };
    expect((await api(broken).get('/assessments/vehicle-options')).status).toBe(503);
    expect((await api(broken).get('/assessments/templates/GASOLINE')).status).toBe(200);
  });
});

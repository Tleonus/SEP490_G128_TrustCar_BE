import express from 'express';
import request from 'supertest';
import { describe, expect, jest, test } from '@jest/globals';
import { Permissions, ROLE_PERMISSIONS, Roles } from '../src/constants/appConstants.js';
import { PreliminaryAssessmentResult } from '../src/app/customer_cpo/domain/assessmentScore.js';
import { createPurchaseProposalRouter } from '../src/app/customer_cpo/interface/purchaseProposalRouter.js';
import { createCustomerPurchaseApplication } from '../src/app/customer_cpo/purchase.router.js';

// Mount the real API router without loading the unrelated Google sign-in SDK in Jest.
jest.unstable_mockModule('firebase-admin/auth', () => ({ getAuth: jest.fn() }));
const { default: apiRouter } = await import('../src/routes/index.js');

const path = '/api/v1/staff/customer-cpo/purchase-proposals';
const input = {
  requestId: 'proposal-1',
  vehicle: { make: 'Toyota', model: 'Camry', year: 2022, mileage: 30000 },
  outsideCosts: [{ code: 'REPAIR', amountVnd: 10000000, evidenceRef: 'receipt-123' }],
  customerDesiredPriceVnd: 380000000,
};
const asOf = Date.parse('2026-11-30T08:00:00Z');
const fields = [
  { id: 'make', label: 'Hãng', type: 'TEXT', required: true, config: { maxLength: 60 } },
  { id: 'model', label: 'Dòng', type: 'TEXT', required: true, config: { maxLength: 100 } },
  { id: 'year', label: 'Năm', type: 'NUMBER', required: true, config: { min: 1900, max: 2030, integer: true } },
  { id: 'mileage', label: 'Odo', type: 'NUMBER', required: true, config: { min: 0, max: 2000000, integer: true } },
  { id: 'condition', label: 'Động cơ', type: 'SINGLE_CHOICE', required: true,
    config: { options: [{ id: 'pass', label: 'Đạt', result: 'PASS' }, { id: 'fail', label: 'Chưa đạt', result: 'FAIL' }] } },
];
const valuationConfig = {
  pricingVersion: 'price-v1',
  pricing: { minimumSamples: 2, minimumInternalSamples: 1, listingMaxAgeDays: 90, saleMaxAgeDays: 180,
    yearRadius: 1, mileageToleranceKm: 30000, lowerPercentile: 0, upperPercentile: 1, queryLimit: 100, maxTimeMs: 800 },
  market: { enabled: true, maxAgeDays: 14, queryLimit: 10, detailLimit: 3 },
  policies: [{
    templateKey: 'GASOLINE', revision: 4, version: 'inspection-v4', minimumScore: 1, minimumCompleteness: 1,
    allowedAssessmentStatuses: [PreliminaryAssessmentResult.ELIGIBLE], fields,
    valuationFields: fields.slice(0, 4).map(field => ({ ...field, reuseFrom: field.id })),
    criteria: { ENGINE: { verification: 'DECLARATION', required: true, excludesOnFail: false,
      maxPoints: 1, answerField: 'condition' } },
  }],
};
const purchaseConfig = {
  version: 'purchase-v1', valuationPolicyVersion: 'price-v1', targetProfitVnd: 30000000,
  riskReserveVnd: 5000000, resalePriceStrategy: 'LOWER_BOUND',
};

function fixture(overrides) {
  const records = new Map();
  const collection = {
    findOne: jest.fn(async ({ _id }) => records.get(_id) ?? null),
    findOneAndUpdate: jest.fn(async ({ _id }, { $setOnInsert }) => {
      if (!records.has(_id)) records.set(_id, structuredClone($setOnInsert));
      return records.get(_id);
    }),
  };
  const cursor = { sort: () => cursor, limit: () => cursor, maxTimeMS: () => cursor, lean: async () => [
    { ...input.vehicle, _id: 'stock-1', listedDate: new Date(asOf - 1000), price: 400000000 },
  ] };
  const aggregate = { option: () => aggregate, exec: async () => [] };
  const cars = { collection: { name: 'cars' }, find: jest.fn(() => cursor) };
  const sales = { aggregate: jest.fn(() => aggregate) };
  const marketPrices = { readComparables: jest.fn(async () => [{
    ...input.vehicle, id: 'market-1', source: 'reefapi-chotot', kind: 'MARKET_ASKING', priceBasis: 'FULL_PRICE',
    priceVnd: 420000000, observedAt: asOf - 1000, sellerPhone: 'private-field',
  }]) };
  const application = createCustomerPurchaseApplication({
    collection, cars, sales, valuationConfig, purchaseConfig, marketPrices, now: () => asOf, ...overrides,
  });
  return { application, collection, records, cars, marketPrices };
}

function makeApp(application, options = {}) {
  const { role = Roles.ADMIN, permissions = ROLE_PERMISSIONS[role], actorId = 'admin-1' } = options;
  const app = express();
  app.use(express.json());
  app.use('/api/v1/staff/customer-cpo', createPurchaseProposalRouter({
    auth: (req, _res, next) => {
      if (role) {
        req.user = { roleName: role };
        req.userId = actorId;
        req.userPermissions = permissions;
      }
      next();
    },
    getApplication: () => application,
  }));
  return app;
}

describe('Staff customer CPO purchase proposal API', () => {
  test('mounts the new route behind the production JWT middleware', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1', apiRouter);
    const response = await request(app).post(path).send(input);
    expect(response.status).toBe(401);
    expect(response.body.error_code).toBe('UNAUTHENTICATED');
  });

  test.each([
    [null, [], 401],
    [Roles.CUSTOMER, [Permissions.CUSTOMER_CPO_PURCHASE_PROPOSAL], 403],
    [Roles.SALES_STAFF, ROLE_PERMISSIONS[Roles.SALES_STAFF], 403],
    [Roles.ADMIN, [], 403],
  ])('rejects role %s without authorized staff access before dispatch', async (role, permissions, status) => {
    const application = jest.fn();
    const response = await request(makeApp(application, { role, permissions })).post(path).send(input);
    expect(response.status).toBe(status);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body).toMatchObject({
      request_id: expect.any(String), timestamp: expect.any(String),
      error_code: status === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN',
    });
    expect(application).not.toHaveBeenCalled();
  });

  test.each([
    { resalePriceVnd: 500000000 },
    { riskReserveVnd: 0 },
    { targetProfitVnd: 1 },
    { vehicle: { ...input.vehicle, mileage: '30000' } },
    { vehicle: { ...input.vehicle, phone: 'private-field' } },
    { outsideCosts: [{ code: 'REPAIR', amountVnd: 100, evidenceRef: '' }] },
  ])('rejects unknown fields and invalid types', async change => {
    const application = jest.fn();
    const response = await request(makeApp(application)).post(path).send({ ...input, ...change });
    expect(response.status).toBe(422);
    expect(response.body.error_code).toBe('VALIDATION_ERROR');
    expect(application).not.toHaveBeenCalled();
  });

  test('calculates from internal and market samples and projects the staff DTO', async () => {
    const { application, records } = fixture();
    const response = await request(makeApp(application, {
      role: Roles.SALES_STAFF, permissions: [Permissions.CUSTOMER_CPO_PURCHASE_PROPOSAL],
    })).post(path).send(input);
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      status: 'AVAILABLE', id: expect.any(String), requestId: input.requestId,
      resaleEstimate: { priceVnd: 400000000, range: { minVnd: 400000000, maxVnd: 420000000 },
        sources: [expect.objectContaining({ kind: 'SHOWROOM_LISTING' }), expect.objectContaining({ kind: 'MARKET_ASKING' })] },
      proposal: { ceilingVnd: 355000000, expectedProfitVnd: 30000000, customerPriceStatus: 'ABOVE_CEILING' },
    });
    expect(response.body.data).not.toHaveProperty('actorId');
    expect(response.body.data).not.toHaveProperty('inputHash');
    expect(JSON.stringify(response.body)).not.toContain('private-field');
    expect(records.size).toBe(1);
  });

  test('replays the same normalized input before fetching prices and rejects a changed input', async () => {
    const { application, cars, marketPrices, records } = fixture();
    const app = makeApp(application);
    const first = await request(app).post(path).send(input);
    expect(first.status).toBe(200);
    cars.find.mockImplementation(() => { throw new Error('Price DB unavailable'); });
    const replay = await request(app).post(path).send({
      ...input, vehicle: { mileage: 30000, variant: null, model: ' Camry ', make: 'Toyota', year: 2022 },
      outsideCosts: [{ evidenceRef: 'receipt-123', amountVnd: 10000000, code: 'REPAIR' }],
    });
    const conflict = await request(app).post(path).send({ ...input, customerDesiredPriceVnd: 1 });
    expect(replay.body).toEqual(first.body);
    expect(conflict.status).toBe(409);
    expect(conflict.body.error_code).toBe('PURCHASE_PROPOSAL_REFERENCE_CONFLICT');
    expect(cars.find).toHaveBeenCalledTimes(1);
    expect(marketPrices.readComparables).toHaveBeenCalledTimes(1);
    expect(records.size).toBe(1);
  });

  test('scopes request ID to authenticated staff identity', async () => {
    const { application, records } = fixture();
    const first = await request(makeApp(application)).post(path).send(input);
    const second = await request(makeApp(application, { actorId: 'admin-2' })).post(path).send(input);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.data.id).not.toBe(second.body.data.id);
    expect(records.size).toBe(2);
  });

  test('returns unavailable for missing costs or policy without writing a snapshot', async () => {
    const { application, records } = fixture({ purchaseConfig: null });
    const app = makeApp(application);
    const missingCosts = await request(app).post(path).send({ ...input, outsideCosts: [] });
    const missingPolicy = await request(app).post(path).send(input);
    expect(missingCosts.body.data).toEqual({ status: 'UNAVAILABLE', reason: 'PURCHASE_COSTS_UNAVAILABLE' });
    expect(missingPolicy.body.data).toEqual({ status: 'UNAVAILABLE', reason: 'PURCHASE_POLICY_UNAVAILABLE' });
    expect(records.size).toBe(0);
  });

  test('masks unexpected persistence errors and keeps the customer namespace separate', async () => {
    const { application, collection } = fixture();
    collection.findOne.mockRejectedValue(new Error('internal database connection detail'));
    const app = makeApp(application);
    const failure = await request(app).post(path).send(input);
    const customer = await request(app).post('/api/v1/customer/vehicle-assessments/purchase-proposals').send(input);
    expect(failure.status).toBe(503);
    expect(failure.body.error_code).toBe('PURCHASE_PROPOSAL_UNAVAILABLE');
    expect(JSON.stringify(failure.body)).not.toContain('database connection detail');
    expect(customer.status).toBe(404);
  });
});

/**
 * @file purchase-api.test.js
 * @description Who may call the purchase APIs, request shapes, error answers, the setup script and
 * the unique rules of the repository. The use cases are covered by purchase-integration.test.js.
 *
 * Ref: .sdd/features/car-purchase/SPEC.md (NFR-001, NFR-002, REQ-004, REQ-037)
 */

import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { runSetup } from '../scripts/setup-purchase-requests.js';
import { createCustomerPurchaseRouter } from '../src/app/customer_purchase_requests/router.js';
import { createStaffPurchaseRouter } from '../src/app/staff_purchase_requests/router.js';
import { confirmPaymentSchema } from '../src/app/deposits/validator.js';
import { purchaseError } from '../src/helpers/purchase_requests/domain/status.js';
import { errorHandler } from '../src/middlewares/errorMiddleware.js';
import { createPurchaseRequestRepository, duplicateOf } from '../src/repositories/purchase_requests/purchaseRequestRepository.js';
import { DEPOSIT_PURCHASE_INDEXES, PURCHASE_REQUEST_INDEXES } from '../src/migrations/purchaseRequestIndexes.js';
import { AppError } from '../src/utils/apiResponse.js';

const ID = 'a'.repeat(64);
const HEX = 'b'.repeat(24);
const application = {};
const names = ['submit', 'create', 'list', 'get', 'confirm', 'cancel', 'reassign', 'startDeposit', 'skipDeposit', 'addPolicySlip', 'readPolicySlip'];

const auth = (req, _res, next) => {
  const role = req.get('x-role');
  if (!role) return next(new AppError('Sign in.', 401, 'MSG01'));
  Object.assign(req, { userId: HEX, userRoleNames: [role], user: { roleName: role, ...(role === 'CUSTOMER' ? { customer: 'c1' } : {}) } });
  return next();
};
const app = express();
app.use(express.json());
app.use('/customer', createCustomerPurchaseRouter({ auth, getApplication: async () => application }));
app.use('/staff', createStaffPurchaseRouter({ auth, getApplication: async () => application }));
app.use(errorHandler);
const call = (role, method, path, body) => {
  const pending = request(app)[method](path);
  if (role) pending.set('x-role', role);
  return body ? pending.send(body) : pending;
};

beforeEach(() => names.forEach(name => { application[name] = jest.fn(async () => ({})); }));

describe('access (NFR-001)', () => {
  it.each([
    [null, 'get', `/customer/${ID}`, 401], ['MANAGER', 'get', `/customer/${ID}`, 403], ['SALES_STAFF', 'post', '/customer', 403],
    ['CUSTOMER', 'get', `/staff/${ID}`, 403], ['INSPECTOR_STAFF', 'get', `/staff/${ID}`, 403], ['DELIVERY_STAFF', 'get', `/staff/${ID}`, 403],
    ['SALES_STAFF', 'patch', `/staff/${ID}/assignee`, 403],
  ])('%s %s %s answers %i', async (role, method, path, status) => {
    expect((await call(role, method, path)).status).toBe(status);
    names.forEach(name => expect(application[name]).not.toHaveBeenCalled());
  });

  it('the owner comes from the account, not from the request', async () => {
    await call('CUSTOMER', 'get', `/customer/${ID}?customerId=c2`);
    expect(application.get.mock.calls[0][0]).toMatchObject({ customerId: 'c1', role: 'CUSTOMER' });
  });
});

describe('requests and answers', () => {
  const submission = { requestRef: 'ref-00000001', carId: HEX, contactPhone: '0900000001', paymentPlan: 'FULL' };

  it('creates with 201, answers 200 for a repeated one', async () => {
    application.submit = jest.fn(async () => ({ created: true, request: { id: ID } }));
    expect((await call('CUSTOMER', 'post', '/customer', submission)).status).toBe(201);
    application.submit = jest.fn(async () => ({ created: false, request: { id: ID } }));
    expect((await call('CUSTOMER', 'post', '/customer', submission)).status).toBe(200);
  });

  it.each([
    ['CUSTOMER', '/customer', { ...submission, status: 'VISIT_READY' }], ['CUSTOMER', '/customer', { ...submission, carId: { $ne: null } }],
    ['CUSTOMER', `/customer/${ID}/deposit`, { version: 1, policyVersion: 'x', amountVnd: 1, paymentProvider: 'VNPAY' }],
    ['SALES_STAFF', '/staff', submission], ['MANAGER', `/staff/${ID}/confirm`, {}],
  ])('%s %s refuses a wrong shape', async (role, path, body) => {
    const answer = await call(role, 'post', path, body);
    expect([answer.status, answer.body.code]).toEqual([422, 'VALIDATION_ERROR']);
    expect(answer.body.errors.length).toBeGreaterThan(0);
  });

  it('an impossible id is not found', async () => expect((await call('CUSTOMER', 'get', '/customer/abc')).status).toBe(404));

  it('known errors keep their code; the cause of others stays out of the answer and the log (NFR-002)', async () => {
    application.get = async () => { throw purchaseError('PURCHASE_NOT_FOUND'); };
    expect((await call('CUSTOMER', 'get', `/customer/${ID}`)).body.code).toBe('PURCHASE_NOT_FOUND');
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    application.get = async () => { throw new Error('phone 0900000001'); };
    const answer = await call('CUSTOMER', 'get', `/customer/${ID}`);
    expect([answer.status, answer.body.code]).toEqual([503, 'PURCHASE_UNAVAILABLE']);
    expect(JSON.stringify([answer.body, log.mock.calls])).not.toContain('0900000001');
    log.mockRestore();
  });

  it('a slip needs a file and arrives with its fields', async () => {
    const send = () => call('MANAGER', 'post', `/staff/${ID}/policy-slips`).field('version', '3').field('policyVersion', ID);
    expect((await send()).status).toBe(422);
    const { status } = await send().attach('file', Buffer.from('png'), { filename: 'a.png', contentType: 'image/png' });
    expect(status).toBe(201);
    expect(application.addPolicySlip.mock.calls[0][2]).toEqual({ version: 3, policyVersion: ID, bytes: Buffer.from('png') });
  });

  it('confirming a deposit needs a reference (REQ-037)', () => {
    expect(confirmPaymentSchema.validate({}).error).toBeDefined();
    expect(confirmPaymentSchema.validate({ paymentReference: ' ' }).error).toBeDefined();
    expect(confirmPaymentSchema.validate({ paymentReference: 'PT-1' }).error).toBeUndefined();
  });
});

describe('storage', () => {
  it('refuses to work without the unique indexes (REQ-004)', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const requests = { findOneAndUpdate() {}, indexes: jest.fn(async () => []) };
    const repository = createPurchaseRequestRepository({ requests });
    await expect(repository.assertReady()).rejects.toMatchObject({ code: 'PURCHASE_UNAVAILABLE' });
    requests.indexes.mockResolvedValue(PURCHASE_REQUEST_INDEXES.map(({ key, options }) => ({ key, ...options })));
    await repository.assertReady();
    await repository.assertReady();
    expect(requests.indexes).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it.each([[{ code: 1 }, 'CODE'], [{ ownerId: 1, carId: 1 }, 'OPEN_REQUEST'], [{ _id: 1 }, 'REFERENCE'], [{ car: 1 }, null]])(
    'tells which unique rule was broken: %j', (keyPattern, kind) => expect(duplicateOf({ code: 11000, keyPattern })).toBe(kind),
  );
});

describe('setup:purchase-requests', () => {
  function fakeDb() {
    const stored = new Map([['deposits', [{ name: '_id_', key: { _id: 1 } }]]]);
    return {
      stored, databaseName: 'fixture_db',
      listCollections: ({ name }) => ({ toArray: async () => (stored.has(name) ? [{ name }] : []) }),
      createCollection: async name => { stored.set(name, []); },
      collection: name => ({ indexes: async () => stored.get(name), createIndex: async (key, options) => { stored.get(name).push({ key, ...options }); } }),
    };
  }
  const run = async (db, ...argv) => {
    const lines = [];
    const { exitCode } = await runSetup({ argv, db, log: line => lines.push(line) });
    return { exitCode, output: lines.join('\n') };
  };

  it('only reports by default, and needs the right database name to write', async () => {
    const db = fakeDb();
    expect(await run(db)).toMatchObject({ exitCode: 0, output: expect.stringContaining('nothing was written') });
    expect((await run(db, '--apply')).exitCode).toBe(2);
    expect((await run(db, '--apply', '--confirm-db=other')).exitCode).toBe(2);
    expect(db.stored.has('purchase_requests')).toBe(false);
  });

  it('creates what is missing once', async () => {
    const db = fakeDb();
    await run(db, '--apply', '--confirm-db=fixture_db');
    await run(db, '--apply', '--confirm-db=fixture_db');
    expect(db.stored.get('purchase_requests')).toHaveLength(PURCHASE_REQUEST_INDEXES.length);
    expect(db.stored.get('deposits')).toHaveLength(1 + DEPOSIT_PURCHASE_INDEXES.length);
  });

  it('stops when another index has the name', async () => {
    const db = fakeDb();
    db.stored.set('purchase_requests', [{ name: 'uniq_code', key: { code: 1 } }]);
    expect(await run(db, '--apply', '--confirm-db=fixture_db')).toMatchObject({ exitCode: 1, output: expect.stringContaining('uniq_code') });
    expect(db.stored.get('purchase_requests')).toHaveLength(1);
  });
});

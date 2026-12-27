import express from 'express';
import request from 'supertest';
import { AppError } from '../../src/utils/apiResponse.js';
import { errorHandler } from '../../src/middlewares/errorMiddleware.js';
import { createCustomerSellRequestRouter } from '../../src/app/customer_sell_requests/router.js';
import { createCustomerSellRequestApplication } from '../../src/app/customer_sell_requests/service.js';
import { createStaffSellRequestRouter } from '../../src/app/staff_sell_requests/router.js';
import { createStaffSellRequestActions } from '../../src/helpers/sell_requests/usecases/staffActions.js';
import { createSellRequestRepository } from '../../src/repositories/sell_requests/sellRequestRepository.js';
import { PHOTO_CATALOG } from '../../src/helpers/customer_cpo/domain/photoCatalog.js';
import { getDefaultBaseSettings } from '../../src/config/baseSettings.js';
import { fakeSellRequestCollection, requiredPhotoAnswers, requiredPhotos } from './fakeSellRequests.js';

export const now = Date.parse('2026-12-28T03:00:00.000Z');
export const visitAt = '2026-12-29T03:00:00.000Z';
export const range = { minVnd: 410000000, maxVnd: 440000000 };
export const CUSTOMER = '/api/v1/customer/sell-requests';
export const STAFF = '/api/v1/staff/sell-requests';

export const users = {
  customer: { id: 'user-1', roles: ['CUSTOMER'], customer: 'customer-1' },
  otherCustomer: { id: 'user-2', roles: ['CUSTOMER'], customer: 'customer-2' },
  inspector: { id: 'a'.repeat(24), roles: ['INSPECTOR_STAFF'], fullName: 'Kiểm định Một' },
  otherInspector: { id: 'b'.repeat(24), roles: ['INSPECTOR_STAFF'], fullName: 'Kiểm định Hai' },
  manager: { id: 'c'.repeat(24), roles: ['MANAGER'], fullName: 'Quản lý' },
  sales: { id: 'd'.repeat(24), roles: ['SALES_STAFF'], fullName: 'Bán hàng' },
  delivery: { id: 'e'.repeat(24), roles: ['DELIVERY_STAFF'], fullName: 'Giao xe' },
};

const auth = (req, _res, next) => {
  const user = users[req.get('x-test-user')];
  if (!user) return next(new AppError('Sign in.', 401, 'MSG01'));
  Object.assign(req, { userId: user.id, userRoleNames: user.roles, user: { ...user, roleName: user.roles[0] } });
  return next();
};

const estimate = {
  id: 'attempt-1', ownerId: 'customer-1', assessmentId: 'assessment-1',
  result: { pricing: { status: 'ESTIMATED', asOf: 1, method: 'M', policyVersion: 'secret-policy', range: { minVnd: 400000001, maxVnd: 450000001 } } },
};

/** The two real routers over an in-memory collection, signed in by the `x-test-user` header. */
export function sellRequestApi({ valuation = estimate } = {}) {
  const requests = fakeSellRequestCollection();
  const repository = createSellRequestRepository({ requests });
  const drafts = { findByOwner: async (id, ownerId) => (ownerId !== 'customer-1' || !id.startsWith('assessment-') ? null : {
    id, ownerId, status: id === 'assessment-draft' ? 'DRAFT' : 'SUBMITTED', templateKey: 'GASOLINE', revision: 1,
    submittedAt: '2026-12-26T03:00:00.000Z',
    // `assessment-old` was submitted before photos became mandatory.
    evidence: id === 'assessment-old' ? [] : requiredPhotos,
    submission: { answers: { make: 'Mazda', model: 'CX-5', ...(id === 'assessment-old' ? {} : requiredPhotoAnswers) },
      evidenceIds: id === 'assessment-old' ? [] : requiredPhotos.map(photo => photo.id), assessment: { status: 'NEEDS_INFORMATION' } },
  }) };
  const customerApplication = createCustomerSellRequestApplication({
    sellRequests: repository, drafts, valuations: { findLatestEstimated: async () => valuation },
    templates: { describe: async () => ({ fields: [...PHOTO_CATALOG], criteria: [{ id: 'ENGINE', label: 'Động cơ' }] }) },
    businessHours: async () => getDefaultBaseSettings().businessHours, now: () => now,
  });
  const staffApplication = createStaffSellRequestActions({
    sellRequests: repository, now: () => now, customers: { namesOf: async () => new Map([['customer-1', 'Khách Một']]) },
    staff: { findById: async id => {
      const user = Object.values(users).find(item => item.id === id);
      return user ? { id, name: user.fullName, roles: user.roles, active: true } : null;
    } },
    media: { read: async () => ({ bytes: Buffer.from('png-bytes'), contentType: 'image/png' }) },
  });

  const app = express();
  app.use(express.json());
  app.use(CUSTOMER, createCustomerSellRequestRouter({ auth, getApplication: async () => customerApplication }));
  app.use(STAFF, createStaffSellRequestRouter({ auth, getApplication: async () => staffApplication }));
  app.use(errorHandler);
  const as = user => {
    const call = method => (path, body) => {
      const pending = request(app)[method](path);
      if (user) pending.set('x-test-user', user);
      return body === undefined ? pending : pending.send(body);
    };
    return { get: call('get'), post: call('post'), patch: call('patch'), put: call('put') };
  };
  const submit = async (reference = 'ref-1', assessmentId = 'assessment-1') => (
    await as('customer').post(CUSTOMER, { assessmentId, requestRef: reference, contactPhone: '0900000001', desiredPriceVnd: 500000000 })
  ).body.data;
  return { as, submit, requests, repository };
}

export const review = version => ({
  version, checklist: [{ id: 'ENGINE', label: 'Động cơ', result: 'PASS' }], range, note: 'Xe tốt',
});

/** Moves a new request to a quoted state through the public APIs. */
export async function quoted(api) {
  const { id } = await api.submit();
  await api.as('inspector').post(`${STAFF}/${id}/claim`, { version: 1 });
  await api.as('inspector').post(`${STAFF}/${id}/quote`, review(2));
  return id;
}

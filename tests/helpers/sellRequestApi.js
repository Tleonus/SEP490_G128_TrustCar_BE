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
import { contractTerms, showroom } from './contractRecords.js';
import { handoverContent, requiredItems } from './handoverRecords.js';
import { fakeSellRequestCollection, finishedInspection, inspectionTemplate, requiredPhotoAnswers, requiredPhotos } from './fakeSellRequests.js';

export const now = Date.parse('2026-12-28T03:00:00.000Z');
export const visitAt = '2026-12-29T03:00:00.000Z';
export const priceVnd = 430000000;
export const CUSTOMER = '/api/v1/customer/sell-requests';
export const STAFF = '/api/v1/staff/sell-requests';

export const users = {
  customer: { id: 'user-1', roles: ['CUSTOMER'], customer: 'customer-1' },
  otherCustomer: { id: 'user-2', roles: ['CUSTOMER'], customer: 'customer-2' },
  inspector: { id: 'a'.repeat(24), roles: ['INSPECTOR_STAFF'], fullName: 'Kiểm định Một' },
  otherInspector: { id: 'b'.repeat(24), roles: ['INSPECTOR_STAFF'], fullName: 'Kiểm định Hai' },
  manager: { id: 'c'.repeat(24), roles: ['MANAGER'], fullName: 'Quản lý' },
  otherManager: { id: 'f'.repeat(24), roles: ['MANAGER'], fullName: 'Quản lý Hai' },
  sales: { id: 'd'.repeat(24), roles: ['SALES_STAFF'], fullName: 'Bán hàng' },
  otherSales: { id: '9'.repeat(24), roles: ['SALES_STAFF'], fullName: 'Bán hàng Hai' },
  delivery: { id: 'e'.repeat(24), roles: ['DELIVERY_STAFF'], fullName: 'Giao xe' },
  otherDelivery: { id: '8'.repeat(24), roles: ['DELIVERY_STAFF'], fullName: 'Giao xe Hai' },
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
export function sellRequestApi({ valuation = estimate, notify, drafts: ownDrafts, fields = [...PHOTO_CATALOG] } = {}) {
  let clock = now;
  const files = new Map();
  const inspectionMedia = {
    put: async (id, bytes) => { files.set(id, bytes); return { publicId: `private/${id}`, format: 'png' }; },
    read: async ({ id }) => ({ bytes: files.get(id), contentType: 'image/png' }), remove: async ({ id }) => { files.delete(id); },
  };
  const requests = fakeSellRequestCollection();
  const repository = createSellRequestRepository({ requests });
  const drafts = ownDrafts ?? { findByOwner: async (id, ownerId) => (ownerId !== 'customer-1' || !id.startsWith('assessment-') ? null : {
    id, ownerId, status: id === 'assessment-draft' ? 'DRAFT' : 'SUBMITTED', templateKey: 'GASOLINE', revision: 1,
    submittedAt: '2026-12-26T03:00:00.000Z',
    // `assessment-old` was submitted before photos became mandatory.
    evidence: id === 'assessment-old' ? [] : requiredPhotos,
    submission: { answers: { make: 'Mazda', model: 'CX-5', ...(id === 'assessment-old' ? {} : requiredPhotoAnswers) },
      evidenceIds: id === 'assessment-old' ? [] : requiredPhotos.map(photo => photo.id), assessment: { status: 'NEEDS_INFORMATION' } },
  }) };
  const customerApplication = createCustomerSellRequestApplication({
    sellRequests: repository, drafts, valuations: { findLatestEstimated: async () => valuation },
    templates: { describe: async () => ({ fields, criteria: [{ id: 'ENGINE', label: 'Động cơ' }] }) },
    businessHours: async () => getDefaultBaseSettings().businessHours, now: () => clock, assessmentMedia: inspectionMedia, inspectionMedia, handoverMedia: inspectionMedia, notify,
  });
  const staffApplication = createStaffSellRequestActions({
    sellRequests: repository, now: () => clock, notify, inspectionMedia, contractMedia: inspectionMedia,
    handoverMedia: inspectionMedia, handoverPageMedia: inspectionMedia, showroom: async () => showroom,
    businessHours: async () => getDefaultBaseSettings().businessHours,
    inspectionTemplates: { findCurrent: async () => inspectionTemplate }, customers: { namesOf: async () => new Map([['customer-1', 'Khách Một']]) },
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
    return { get: call('get'), post: call('post'), patch: call('patch'), put: call('put'), delete: call('delete') };
  };
  const submit = async (reference = 'ref-1', assessmentId = 'assessment-1') => (
    await as('customer').post(CUSTOMER, { assessmentId, requestRef: reference, contactPhone: '0900000001', desiredPriceVnd: 500000000 })
  ).body.data;
  return { as, submit, requests, repository, files, setClock: value => { clock = Date.parse(value); } };
}

export const review = version => ({
  version, priceVnd, checklist: [
    { id: 'ENGINE', label: 'Động cơ', score: 8 },
    ...requiredPhotos.map(({ fieldId }) => ({ id: fieldId, label: fieldId, score: 7 })),
  ], note: 'Xe tốt',
});

/** Moves a new request to a quoted state through the public APIs. */
export async function quoted(api) {
  const { id } = await api.submit();
  await api.as('inspector').post(`${STAFF}/${id}/claim`, { version: 1 });
  await api.as('inspector').post(`${STAFF}/${id}/quote`, review(2));
  return id;
}

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Sends one photo of the second appraisal as the form the browser sends. */
export const uploadPhoto = (api, user, id, version, { itemId = 'BRAKE', bytes = png, contentType = 'image/png' } = {}) => (
  api.as(user).post(`${STAFF}/${id}/inspection/photos`).field('version', String(version)).field('itemId', itemId)
    .attach('file', bytes, { filename: 'anh.png', contentType })
);

/** The booked car is at the showroom; it is at version 5. */
export async function inspecting(api) {
  const id = await quoted(api);
  await api.as('customer').post(`${CUSTOMER}/${id}/accept`, { version: 3, quoteVersion: 1, visitAt });
  api.setClock(visitAt);
  await api.as('inspector').post(`${STAFF}/${id}/arrival`, { version: 4, arrived: true });
  return id;
}

/** One photo and an offer of 425 million; it is at version 7. */
export async function offered(api) {
  const id = await inspecting(api);
  await uploadPhoto(api, 'inspector', id, 5);
  await api.as('inspector').post(`${STAFF}/${id}/offer`, { version: 6, ...finishedInspection });
  return id;
}

/** The customer agreed to sell; it is at version 8. */
export async function agreed(api) {
  const id = await offered(api);
  await api.as('customer').post(`${CUSTOMER}/${id}/decision`, { version: 7, offerVersion: 1, choice: 'SELL' });
  return id;
}

/** The customer chose to consign; it is at version 8. */
export async function consigned(api) {
  const id = await offered(api);
  await api.as('customer').post(`${CUSTOMER}/${id}/decision`, { version: 7, offerVersion: 1, choice: 'CONSIGN' });
  return id;
}

export const uploadPage = (api, user, id, version, { bytes = png } = {}) => (
  api.as(user).post(`${STAFF}/${id}/contract/pages`).field('version', String(version)).attach('file', bytes, { filename: 'trang.png', contentType: 'image/png' })
);

/** Claimed by `sales` and waiting for the Manager; it is at version 10. */
export async function inContractReview(api, terms = {}) {
  const id = await consigned(api);
  await api.as('sales').post(`${STAFF}/${id}/contract/claim`, { version: 8 });
  await api.as('sales').post(`${STAFF}/${id}/contract/submit`, { version: 9, terms: { ...contractTerms, ...terms } });
  return id;
}

/** Approved and scanned; it is at version 12. The clock reads 29 December in Vietnam. */
export async function contractApproved(api, terms) {
  const id = await inContractReview(api, terms);
  await api.as('manager').post(`${STAFF}/${id}/contract/approval`, { version: 10 });
  await uploadPage(api, 'sales', id, 11);
  return id;
}

/** It is at version 13. */
export async function contractSigned(api, terms) {
  const id = await contractApproved(api, terms);
  await api.as('sales').post(`${STAFF}/${id}/contract/signature`, { version: 12, contractVersion: 1, signedOn: '2026-12-29' });
  return id;
}

export const payment = { amountVnd: 7000000, method: 'TRANSFER', receivedOn: '2026-12-29', reference: 'FT-BIMAT' };

/** It is at version 14. */
export async function contractPaid(api, terms) {
  const id = await contractSigned(api, terms);
  await api.as('sales').post(`${STAFF}/${id}/payment`, { version: 13, ...payment });
  return id;
}

export const uploadHandover = (api, user, id, version, { itemId = null, bytes = png } = {}) => {
  const form = api.as(user).post(`${STAFF}/${id}/handover/${itemId ? 'photos' : 'pages'}`).field('version', String(version));
  if (itemId) form.field('itemId', itemId);
  return form.attach('file', bytes, { filename: 'xe.png', contentType: 'image/png' });
};

export const received = { ...handoverContent, receivedAt: visitAt };

/** `delivery` has the job; it is at version 15. */
export async function handoverClaimed(api) {
  const id = await contractPaid(api);
  await api.as('delivery').post(`${STAFF}/${id}/handover/claim`, { version: 14 });
  return id;
}

/** Filled in, six photos and one signed page; it is at version 23. */
export async function handoverReady(api, content = {}) {
  const id = await handoverClaimed(api);
  await api.as('delivery').put(`${STAFF}/${id}/handover`, { version: 15, content: { ...received, ...content } });
  for (const [index, itemId] of requiredItems.entries()) await uploadHandover(api, 'delivery', id, 16 + index, { itemId });
  await uploadHandover(api, 'delivery', id, 22);
  return id;
}

/** It is at version 24. */
export async function inHandoverReview(api, content) {
  const id = await handoverReady(api, content);
  await api.as('delivery').post(`${STAFF}/${id}/handover/submit`, { version: 23 });
  return id;
}

/** It is at version 25. */
export async function handoverApproved(api) {
  const id = await inHandoverReview(api);
  await api.as('manager').post(`${STAFF}/${id}/handover/approval`, { version: 24 });
  return id;
}

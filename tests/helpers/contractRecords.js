import { offeredRecord } from './fakeSellRequests.js';

/** Invented values only. */
export const contractTerms = {
  ownerName: 'Khách Một', ownerPhone: '0900000001', make: 'Mazda', model: 'CX-5', variant: 'Premium', year: 2021,
  color: 'Trắng', mileage: 42000, plate: '30A-000.01', vin: 'TESTVN00000000001', engineNumber: 'TESTENGINE01',
  location: 'AT_SHOWROOM', minPriceVnd: 420000000, feeVnd: 15000000, payableVnd: 7000000, durationDays: 90, extraTerms: null,
};
export const showroom = { name: 'Showroom Thử', address: 'Địa chỉ thử', phone: '0900000002' };
export const salesHandler = { id: 'sales-1', name: 'Bán hàng' };

export const consignedRecord = (overrides = {}) => offeredRecord({
  status: 'CONSIGNMENT_REQUESTED', decision: { choice: 'CONSIGN', offerVersion: 1, priceVnd: 425000000, at: '2026-12-29T05:00:00.000Z' },
  ...overrides,
});

const contractVersion = (terms = {}) => ({
  version: 1, terms: { ...contractTerms, ...terms }, showroom, submittedBy: salesHandler, submittedAt: '2026-12-29T06:00:00.000Z',
  status: 'APPROVED', decidedBy: { id: 'manager-1', name: 'Quản lý' }, decidedAt: '2026-12-30T02:00:00.000Z', reason: null,
});

export const approvedRecord = (terms = {}, overrides = {}) => consignedRecord({
  status: 'CONTRACT_APPROVED',
  contract: {
    handler: salesHandler, draft: null, versions: [contractVersion(terms)], signature: null,
    pages: [{ id: 'page-1', publicId: 'private/page-1', format: 'jpeg' }],
  },
  payments: [], ...overrides,
});

export const signedRecord = (terms = {}, overrides = {}) => {
  const record = approvedRecord(terms);
  const signature = { version: 1, signedOn: '2026-12-30', by: salesHandler, at: '2026-12-30T03:00:00.000Z' };
  return { ...record, status: 'CONTRACT_SIGNED', contract: { ...record.contract, signature }, ...overrides };
};

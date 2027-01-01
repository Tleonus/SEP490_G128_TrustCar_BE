import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { createCustomerSellRequestActions } from '../src/helpers/sell_requests/usecases/customerActions.js';
import { createStaffSellRequestActions } from '../src/helpers/sell_requests/usecases/staffActions.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { getDefaultBaseSettings } from '../src/config/baseSettings.js';
import {
  agreedRecord, fakeSellRequestCollection, finishedInspection, inspectingRecord, offeredRecord, scheduledRecord,
} from './helpers/fakeSellRequests.js';

const customer = { id: 'user-1', customerId: 'customer-1' };
const inspector = { id: 'inspector-1', name: 'Kiểm định Một', roles: ['INSPECTOR_STAFF'] };
const conflict = { code: 'SELL_REQUEST_STATE_CONFLICT', statusCode: 409 };
const changed = { code: 'OFFER_VERSION_CHANGED', statusCode: 409 };
let repository;
let actions;
let notify;

const create = ({ ownerId, requestRef, ...data }) => repository.createIfAbsent({ ownerId, requestRef }, data);
const answer = (choice, change = {}) => ({ version: 1, offerVersion: 1, choice, ...change });

beforeEach(() => {
  repository = createSellRequestRepository({ requests: fakeSellRequestCollection() });
  notify = jest.fn();
  actions = createCustomerSellRequestActions({
    sellRequests: repository, notify, now: () => Date.parse('2026-12-30T03:00:00.000Z'),
    businessHours: async () => getDefaultBaseSettings().businessHours,
    inspectionMedia: { read: async () => ({ bytes: Buffer.from('x'), contentType: 'image/jpeg' }) },
  });
});

describe('answering an offer', () => {
  test.each([['SELL', 'SALE_AGREED'], ['CONSIGN', 'CONSIGNMENT_REQUESTED'], ['DECLINE', 'RETURNED']])('%s leads to %s', async (choice, status) => {
    const { id } = await create(offeredRecord());
    expect(await actions.decide(customer, id, answer(choice, { reason: 'Giá thấp' }))).toMatchObject({ status, version: 2 });
    const record = await repository.findById(id);
    expect(record.decision).toEqual({ choice, offerVersion: 1, priceVnd: 425000000, at: '2026-12-30T03:00:00.000Z', channel: 'WEB', slipIds: [] });
    expect(record.history.at(-1)).toMatchObject({ from: 'OFFERED', to: status, actorRole: 'CUSTOMER', reason: 'Giá thấp', detail: { offerVersion: 1 } });
    expect(record.closedReason).toBe(choice === 'DECLINE' ? 'Giá thấp' : null);
    expect(notify.mock.calls.map(([job]) => job.event)).toEqual(choice === 'DECLINE' ? ['RETURNED'] : []);
    await expect(actions.decide(customer, id, answer('SELL', { version: 2 }))).rejects.toMatchObject(conflict);
  });

  test('an older offer or an unknown choice changes nothing', async () => {
    const [offer] = offeredRecord().offers;
    const record = await create(offeredRecord({ offers: [offer, { ...offer, version: 2 }] }));
    await expect(actions.decide(customer, record.id, answer('SELL'))).rejects.toMatchObject(changed);
    await expect(actions.decide(customer, record.id, answer('toString', { offerVersion: 2 }))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(actions.decide(customer, record.id, answer('SELL', { version: 9, offerVersion: 2 }))).rejects.toMatchObject(conflict);
    expect(await repository.findById(record.id)).toEqual(record);
  });

  test('when staff change the price at the same moment, the customer is told about the price', async () => {
    const { id } = await create(offeredRecord());
    const staff = createStaffSellRequestActions({ sellRequests: repository, customers: { namesOf: async () => new Map() } });
    const update = repository.updateIfCurrent;
    repository.updateIfCurrent = async (...args) => {
      repository.updateIfCurrent = update;
      await staff.offer(inspector, id, { version: 1, ...finishedInspection, priceVnd: 400000000 });
      return update(...args);
    };
    await expect(actions.decide(customer, id, answer('SELL'))).rejects.toMatchObject(changed);
    expect(await repository.findById(id)).toMatchObject({ status: 'OFFERED', decision: null, offers: [{ version: 1 }, { version: 2 }] });
  });

  test('someone else cannot answer or open the photos', async () => {
    const record = await create(offeredRecord());
    const other = { id: 'user-2', customerId: 'customer-2' };
    await expect(actions.decide(other, record.id, answer('SELL'))).rejects.toMatchObject({ statusCode: 404 });
    await expect(actions.readInspectionPhoto(other, record.id, 'visit-photo-1')).rejects.toMatchObject({ statusCode: 404 });
    expect(await repository.findById(record.id)).toEqual(record);
  });
});

test('photos open only after they were sent with an offer', async () => {
  const draft = await create(inspectingRecord());
  await expect(actions.readInspectionPhoto(customer, draft.id, 'visit-photo-1')).rejects.toMatchObject({ statusCode: 404 });
  const { id } = await create({ ...offeredRecord(), requestRef: 'ref-2', input: { assessmentId: 'a2' } });
  expect(await actions.readInspectionPhoto(customer, id, 'visit-photo-1')).toMatchObject({ contentType: 'image/jpeg' });
  await expect(actions.readInspectionPhoto(customer, id, 'other')).rejects.toMatchObject({ statusCode: 404 });
});

test('a missed visit can be booked again under the same rules', async () => {
  const { id } = await create(scheduledRecord({ status: 'VISIT_MISSED' }));
  const invalid = { code: 'VALIDATION_ERROR' };
  await expect(actions.reschedule(customer, id, { version: 1, visitAt: '2026-12-30T05:00:00.000Z' })).rejects.toMatchObject(invalid);
  expect(await actions.reschedule(customer, id, { version: 1, visitAt: '2026-12-31T03:00:00.000Z' }))
    .toMatchObject({ status: 'VISIT_SCHEDULED', visit: { scheduledAt: '2026-12-31T03:00:00.000Z' } });
});

test.each([
  ['VISIT_MISSED', scheduledRecord], ['INSPECTING', inspectingRecord], ['OFFERED', offeredRecord], ['SALE_AGREED', agreedRecord],
  ['PURCHASE_REVIEW', agreedRecord], ['CONSIGNMENT_REQUESTED', agreedRecord],
])('the customer may still stop from %s', async (status, make) => {
  const { id } = await create(make({ status }));
  expect(await actions.withdraw(customer, id, { version: 1 })).toMatchObject({ status: 'WITHDRAWN' });
});

test.each(['PURCHASE_APPROVED', 'RETURNED'])('nothing changes a request that ended as %s', async status => {
  const record = await create(agreedRecord({ status }));
  await expect(actions.withdraw(customer, record.id, { version: 1 })).rejects.toMatchObject(conflict);
  await expect(actions.decide(customer, record.id, answer('SELL'))).rejects.toMatchObject(conflict);
  await expect(actions.reschedule(customer, record.id, { version: 1, visitAt: '2026-12-31T03:00:00.000Z' })).rejects.toMatchObject(conflict);
  expect(await repository.findById(record.id)).toEqual(record);
});

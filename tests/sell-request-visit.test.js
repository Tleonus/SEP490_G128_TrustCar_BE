import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { createStaffSellRequestActions } from '../src/helpers/sell_requests/usecases/staffActions.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import {
  fakeSellRequestCollection, inspectionTemplate, scheduledRecord, visitScheduledAt,
} from './helpers/fakeSellRequests.js';

const inspector = { id: 'inspector-1', name: 'Kiểm định Một', roles: ['INSPECTOR_STAFF'] };
const otherInspector = { id: 'inspector-2', name: 'Kiểm định Hai', roles: ['INSPECTOR_STAFF'] };
const manager = { id: 'manager-1', name: 'Quản lý', roles: ['MANAGER'] };
const sales = { id: 'sales-1', name: 'Bán hàng', roles: ['SALES_STAFF'] };
const invalid = { code: 'VALIDATION_ERROR', statusCode: 422 };
const conflict = { code: 'SELL_REQUEST_STATE_CONFLICT', statusCode: 409 };
const forbidden = { code: 'FORBIDDEN', statusCode: 403 };
const mismatch = { code: 'VISIT_TIME_MISMATCH', statusCode: 409 };
const visitTime = Date.parse(visitScheduledAt);
let repository;
let actions;
let notify;
let clock;
let templates;

const create = ({ ownerId, requestRef, ...data }) => repository.createIfAbsent({ ownerId, requestRef }, data);

beforeEach(() => {
  clock = visitTime;
  repository = createSellRequestRepository({ requests: fakeSellRequestCollection() });
  notify = jest.fn();
  templates = { findCurrent: jest.fn(async () => inspectionTemplate) };
  actions = createStaffSellRequestActions({
    sellRequests: repository, notify, now: () => clock, inspectionTemplates: templates, customers: { namesOf: async () => new Map() },
  });
});

describe('the customer arrives', () => {
  test('opens the second appraisal with the showroom form', async () => {
    const { id } = await create(scheduledRecord());
    expect(await actions.arrive(inspector, id, { version: 1 })).toMatchObject({ status: 'INSPECTING', version: 2 });
    expect(templates.findCurrent).toHaveBeenCalledWith('GASOLINE');
    const record = await repository.findById(id);
    expect(record.inspection).toMatchObject({
      templateRevision: 3, arrivedAt: visitScheduledAt, photos: [], draft: { mileage: null, priceVnd: null, conclusion: null },
      items: [{ id: 'ENGINE', label: 'Động cơ', firstResult: 'PASS' }, { id: 'BRAKE', firstResult: null }],
    });
    expect(record.history.at(-1)).toMatchObject({ action: 'ARRIVE', from: 'VISIT_SCHEDULED', to: 'INSPECTING', actorName: 'Kiểm định Một' });
    expect(notify).not.toHaveBeenCalled();
  });

  test('is refused before the booked day', async () => {
    const record = await create(scheduledRecord());
    clock = Date.parse('2026-12-28T23:59:59+07:00');
    await expect(actions.arrive(inspector, record.id, { version: 1 })).rejects.toMatchObject(mismatch);
    expect(await repository.findById(record.id)).toEqual(record);
  });

  test.each([
    ['cannot be read', async () => { throw new Error('down'); }], ['is missing', async () => null], ['is empty', async () => ({ groups: [] })],
  ])('keeps the booking when the form %s', async (_name, findCurrent) => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    templates.findCurrent = findCurrent;
    const record = await create(scheduledRecord());
    await expect(actions.arrive(inspector, record.id, { version: 1 })).rejects.toMatchObject({ code: 'SELL_REQUEST_UNAVAILABLE', statusCode: 503 });
    expect(await repository.findById(record.id)).toEqual(record);
    log.mockRestore();
  });
});

describe('the customer does not come', () => {
  test('is recorded only after the booked time, and the customer is told', async () => {
    const { id } = await create(scheduledRecord());
    await expect(actions.missVisit(inspector, id, { version: 1 })).rejects.toMatchObject(mismatch);
    clock = visitTime + 1;
    expect(await actions.missVisit(manager, id, { version: 1 })).toMatchObject({ status: 'VISIT_MISSED' });
    expect((await repository.findById(id)).history.at(-1)).toMatchObject({ action: 'MISS_VISIT', detail: { visitAt: visitScheduledAt } });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ event: 'VISIT_MISSED' }));
    await expect(actions.arrive(inspector, id, { version: 2 })).rejects.toMatchObject(conflict);
  });
});

test.each([['another inspector', otherInspector], ['sales', sales]])('%s may record neither', async (_name, actor) => {
  const record = await create(scheduledRecord());
  clock = visitTime + 1;
  for (const method of ['arrive', 'missVisit']) await expect(actions[method](actor, record.id, { version: 1 })).rejects.toMatchObject(forbidden);
  expect(await repository.findById(record.id)).toEqual(record);
});

test('the list can show one day of visits', async () => {
  await create(scheduledRecord());
  const query = { page: 1, limit: 20 };
  expect((await actions.list(sales, { ...query, visitDate: '2026-12-29' })).total).toBe(1);
  expect((await actions.list(sales, { ...query, visitDate: '2026-12-30' })).total).toBe(0);
  await expect(actions.list(sales, { ...query, visitDate: '2026-13-01' })).rejects.toMatchObject(invalid);
});

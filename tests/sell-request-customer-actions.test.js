import { beforeEach, describe, expect, test } from '@jest/globals';
import { createCustomerSellRequestActions } from '../src/helpers/sell_requests/usecases/customerActions.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { getDefaultBaseSettings } from '../src/config/baseSettings.js';
import { fakeSellRequestCollection, quotedRecord, sellRequestRecord } from './helpers/fakeSellRequests.js';

const actor = { id: 'user-1', customerId: 'customer-1' };
const stranger = { id: 'user-2', customerId: 'customer-2' };
const visitAt = '2026-12-29T03:00:00.000Z'; // Tuesday 10:00 in Vietnam
const laterVisit = '2026-12-30T03:00:00.000Z';
let now;
let repository;
let actions;

const create = ({ ownerId, requestRef, ...data }) => repository.createIfAbsent({ ownerId, requestRef }, data);
const conflict = { code: 'SELL_REQUEST_STATE_CONFLICT', statusCode: 409 };

beforeEach(() => {
  now = Date.parse('2026-12-28T03:00:00.000Z');
  repository = createSellRequestRepository({ requests: fakeSellRequestCollection() });
  actions = createCustomerSellRequestActions({
    sellRequests: repository, businessHours: async () => getDefaultBaseSettings().businessHours, now: () => now,
  });
});

describe('customer view', () => {
  test('shows no price before a quote and never the suggestion, staff or draft', async () => {
    const record = await create(sellRequestRecord({ status: 'IN_REVIEW', assignee: { id: 's', name: 'Kiểm định Một' },
      draft: { checklist: [], note: 'nội bộ', priceVnd: 12345678 },
      history: [{ at: 'x', action: 'SAVE_REVIEW', to: 'IN_REVIEW' }, { at: 'y', action: 'REASSIGN', to: 'IN_REVIEW', detail: {} }] }));
    const detail = await actions.get(actor, record.id);
    expect(detail).toMatchObject({ status: 'IN_REVIEW', quote: null, milestones: [], vehicle: { make: 'Mazda', variant: null } });
    const list = await actions.list(actor, { page: 1, limit: 20 });
    expect(list.total).toBe(1);
    expect(JSON.stringify([detail, list])).not.toMatch(/400000001|secret-policy|Kiểm định Một|nội bộ|private\/photo/);
  });

  test('shows only the latest quote with its notice', async () => {
    const first = quotedRecord().quotes[0];
    const record = await create(quotedRecord({ quotes: [first, { ...first, version: 2, priceVnd: 520000000 }] }));
    const { quote } = await actions.get(actor, record.id);
    expect(quote).toEqual({
      version: 2, quotedAt: first.quotedAt, priceVnd: 520000000, range: null, averageScore: 7.5, scoredCount: 2, needsVisitCount: 0,
      checklist: first.checklist,
      note: 'Xe tốt', notice: 'Giá tham khảo, chưa phải cam kết mua.',
    });
  });

  test('another customer gets the same 404 as for a missing request, for every operation', async () => {
    const record = await create(quotedRecord());
    const missing = { code: 'SELL_REQUEST_NOT_FOUND', statusCode: 404 };
    const command = { version: 1, quoteVersion: 1, visitAt };
    for (const id of [record.id, 'nothing']) {
      await expect(actions.get(stranger, id)).rejects.toMatchObject(missing);
      await expect(actions.accept(stranger, id, command)).rejects.toMatchObject(missing);
      await expect(actions.reschedule(stranger, id, command)).rejects.toMatchObject(missing);
      await expect(actions.withdraw(stranger, id, command)).rejects.toMatchObject(missing);
    }
    expect((await actions.list(stranger, { page: 1, limit: 20 })).total).toBe(0);
  });
});

describe('accepting a quote', () => {
  test('books the visit and records who, when and which quote', async () => {
    const record = await create(quotedRecord());
    const result = await actions.accept(actor, record.id, { version: 1, quoteVersion: 1, visitAt });
    expect(result).toMatchObject({ status: 'VISIT_SCHEDULED', version: 2, visit: { scheduledAt: visitAt } });
    expect((await repository.findById(record.id)).history.at(-1)).toMatchObject({
      action: 'ACCEPT', actorId: 'user-1', from: 'QUOTED', to: 'VISIT_SCHEDULED', detail: { quoteVersion: 1, visitAt },
      at: new Date(now).toISOString(),
    });
  });

  test.each([
    ['an old quote', { quoteVersion: 0 }, { code: 'QUOTE_VERSION_CHANGED', statusCode: 409 }],
    ['an old record', { version: 9 }, conflict],
    ['the same day', { visitAt: '2026-12-28T05:00:00.000Z' }, { code: 'VALIDATION_ERROR', statusCode: 422 }],
    ['a closed day', { visitAt: '2027-01-03T03:00:00.000Z' }, { code: 'VALIDATION_ERROR', statusCode: 422 }],
  ])('refuses %s and changes nothing', async (_name, change, error) => {
    const record = await create(quotedRecord());
    await expect(actions.accept(actor, record.id, { version: 1, quoteVersion: 1, visitAt, ...change })).rejects.toMatchObject(error);
    expect(await repository.findById(record.id)).toEqual(record);
  });

  test('a quote sent at the same moment wins and the customer is told about it', async () => {
    const record = await create(quotedRecord());
    const update = repository.updateIfCurrent;
    repository.updateIfCurrent = async (...args) => {
      repository.updateIfCurrent = update;
      await update(record, { quote: { ...record.quotes[0], version: 2 }, history: { at: 'now', action: 'QUOTE' } });
      return update(...args);
    };
    await expect(actions.accept(actor, record.id, { version: 1, quoteVersion: 1, visitAt }))
      .rejects.toMatchObject({ code: 'QUOTE_VERSION_CHANGED' });
    expect(await repository.findById(record.id)).toMatchObject({ status: 'QUOTED', visit: null });
  });
});

describe('moving the visit and stopping', () => {
  const scheduled = () => create(quotedRecord({ status: 'VISIT_SCHEDULED', visit: { scheduledAt: visitAt } }));

  test('moves the visit before it starts and keeps the old time in the history', async () => {
    const record = await scheduled();
    expect(await actions.reschedule(actor, record.id, { version: 1, visitAt: laterVisit }))
      .toMatchObject({ status: 'VISIT_SCHEDULED', visit: { scheduledAt: laterVisit } });
    expect((await repository.findById(record.id)).history.at(-1).detail).toEqual({ previousVisitAt: visitAt, visitAt: laterVisit });
  });

  test('refuses to move it afterwards, to an invalid time, or from an old copy', async () => {
    const record = await scheduled();
    await expect(actions.reschedule(actor, record.id, { version: 1, visitAt: 'bad' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(actions.reschedule(actor, record.id, { version: 2, visitAt: laterVisit })).rejects.toMatchObject(conflict);
    now = Date.parse(visitAt);
    await expect(actions.reschedule(actor, record.id, { version: 1, visitAt: laterVisit })).rejects.toMatchObject(conflict);
    expect(await repository.findById(record.id)).toEqual(record);
  });

  test.each(['SUBMITTED', 'IN_REVIEW', 'QUOTED', 'VISIT_SCHEDULED'])('stops from %s, stays readable and then refuses changes', async status => {
    const record = await create(quotedRecord({ status, visit: { scheduledAt: visitAt } }));
    const stopped = await actions.withdraw(actor, record.id, { version: 1, reason: ' Đổi ý ' });
    expect(stopped).toMatchObject({ status: 'WITHDRAWN', closedReason: 'Đổi ý', version: 2 });
    expect(await actions.get(actor, record.id)).toEqual(stopped);
    const command = { version: 2, quoteVersion: 1, visitAt: laterVisit };
    await expect(actions.accept(actor, record.id, command)).rejects.toMatchObject(conflict);
    await expect(actions.reschedule(actor, record.id, command)).rejects.toMatchObject(conflict);
    await expect(actions.withdraw(actor, record.id, command)).rejects.toMatchObject(conflict);
  });

  test('the reason to stop is optional but limited', async () => {
    const record = await create(quotedRecord());
    await expect(actions.withdraw(actor, record.id, { version: 1, reason: 'x'.repeat(1001) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await actions.withdraw(actor, record.id, { version: 1 })).toMatchObject({ closedReason: null });
  });
});

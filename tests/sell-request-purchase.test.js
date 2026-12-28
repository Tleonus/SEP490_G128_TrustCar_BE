import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { createStaffSellRequestActions } from '../src/helpers/sell_requests/usecases/staffActions.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { agreedRecord, fakeSellRequestCollection } from './helpers/fakeSellRequests.js';

const inspector = { id: 'inspector-1', name: 'Kiểm định Một', roles: ['INSPECTOR_STAFF'] };
const otherInspector = { id: 'inspector-2', name: 'Kiểm định Hai', roles: ['INSPECTOR_STAFF'] };
const manager = { id: 'manager-1', name: 'Quản lý', roles: ['MANAGER'] };
const sales = { id: 'sales-1', name: 'Bán hàng', roles: ['SALES_STAFF'] };
const conflict = { code: 'SELL_REQUEST_STATE_CONFLICT', statusCode: 409 };
const forbidden = { code: 'FORBIDDEN', statusCode: 403 };
let repository;
let actions;
let notify;

const create = ({ ownerId, requestRef, ...data }) => repository.createIfAbsent({ ownerId, requestRef }, data);
const pending = { status: 'PENDING', offerVersion: 1, priceVnd: 425000000, sentBy: { id: inspector.id }, sentAt: 'x', decidedBy: null, decidedAt: null, reason: null };
const inPurchaseReview = (overrides = {}) => create(agreedRecord({ status: 'PURCHASE_REVIEW', purchase: pending, ...overrides }));

beforeEach(() => {
  repository = createSellRequestRepository({ requests: fakeSellRequestCollection() });
  notify = jest.fn();
  actions = createStaffSellRequestActions({
    sellRequests: repository, notify, now: () => Date.parse('2026-12-29T06:00:00.000Z'), customers: { namesOf: async () => new Map() },
  });
});

describe('buying the car', () => {
  test('goes from sending, through a refusal, to approval at the agreed price', async () => {
    const { id } = await create(agreedRecord());
    await actions.sendPurchase(inspector, id, { version: 1 });
    await expect(actions.rejectPurchase(manager, id, { version: 2, reason: ' ' })).rejects.toMatchObject({ code: 'REASON_REQUIRED' });
    await actions.rejectPurchase(manager, id, { version: 2, reason: 'Thiếu ảnh khung' });
    expect(await repository.findById(id)).toMatchObject({
      status: 'SALE_AGREED', decision: { choice: 'SELL' }, purchase: { status: 'REJECTED', reason: 'Thiếu ảnh khung', decidedBy: { id: manager.id } },
    });
    expect(notify).not.toHaveBeenCalled();
    await actions.sendPurchase(inspector, id, { version: 3 });
    expect((await repository.findById(id)).purchase).toMatchObject({ status: 'PENDING', reason: null, decidedBy: null });
    await actions.approvePurchase(manager, id, { version: 4 });
    const record = await repository.findById(id);
    expect(record).toMatchObject({
      status: 'PURCHASE_APPROVED', purchase: { status: 'APPROVED', priceVnd: 425000000, offerVersion: 1, decidedBy: { id: manager.id }, decidedAt: '2026-12-29T06:00:00.000Z' },
    });
    expect(record.history.slice(-4).map(({ action }) => action)).toEqual(['SEND_PURCHASE', 'REJECT_PURCHASE', 'SEND_PURCHASE', 'APPROVE_PURCHASE']);
    expect(notify.mock.calls.map(([job]) => job.event)).toEqual(['PURCHASE_APPROVED']);
    await expect(actions.rejectPurchase(manager, id, { version: 5, reason: 'x' })).rejects.toMatchObject(conflict);
  });

  test('a manager who made the offer cannot approve it, also after handing the request over', async () => {
    const [offer] = agreedRecord().offers;
    const record = await inPurchaseReview({ offers: [{ ...offer, offeredBy: { id: manager.id, name: 'Quản lý' } }], assignee: { id: inspector.id, name: 'x' } });
    await expect(actions.approvePurchase(manager, record.id, { version: 1 })).rejects.toMatchObject({ code: 'SELF_APPROVAL_NOT_ALLOWED', statusCode: 403 });
    expect(await repository.findById(record.id)).toEqual(record);
    await expect(actions.approvePurchase({ ...manager, id: 'manager-2' }, record.id, { version: 1 })).resolves.toMatchObject({ status: 'PURCHASE_APPROVED' });
  });

  test('of an approval and a customer stopping, only the first counts', async () => {
    const record = await inPurchaseReview();
    await repository.updateIfCurrent(record, { set: { status: 'WITHDRAWN' }, history: { at: 'x', action: 'WITHDRAW' } });
    await expect(actions.approvePurchase(manager, record.id, { version: 1 })).rejects.toMatchObject(conflict);
    expect(notify).not.toHaveBeenCalled();
  });
});

test.each([['the inspector', inspector], ['sales', sales]])('%s cannot decide for the Manager', async (_name, actor) => {
  const record = await inPurchaseReview();
  await expect(actions.approvePurchase(actor, record.id, { version: 1 })).rejects.toMatchObject(forbidden);
  await expect(actions.rejectPurchase(actor, record.id, { version: 1, reason: 'x' })).rejects.toMatchObject(forbidden);
  expect(await repository.findById(record.id)).toEqual(record);
});

test.each([['another inspector', otherInspector], ['sales', sales]])('%s cannot send the request', async (_name, actor) => {
  const record = await create(agreedRecord());
  await expect(actions.sendPurchase(actor, record.id, { version: 1 })).rejects.toMatchObject(forbidden);
  expect(await repository.findById(record.id)).toEqual(record);
});

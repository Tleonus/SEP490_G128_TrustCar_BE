import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { createStaffSellRequestActions } from '../src/helpers/sell_requests/usecases/staffActions.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { fakeSellRequestCollection } from './helpers/fakeSellRequests.js';
import { signedRecord } from './helpers/contractRecords.js';
import { awaitingRecord, handoverContent, readyRecord, reviewRecord } from './helpers/handoverRecords.js';

const delivery = { id: 'delivery-1', name: 'Giao nhận', roles: ['DELIVERY_STAFF'] };
const otherDelivery = { id: 'delivery-2', name: 'Giao nhận Hai', roles: ['DELIVERY_STAFF'] };
const sales = { id: 'sales-1', name: 'Bán hàng', roles: ['SALES_STAFF'] };
const inspector = { id: 'inspector-1', name: 'Kiểm định Một', roles: ['INSPECTOR_STAFF'] };
const manager = { id: 'manager-1', name: 'Quản lý', roles: ['MANAGER'] };
const otherManager = { id: 'manager-2', name: 'Quản lý Hai', roles: ['MANAGER'] };
const people = [delivery, otherDelivery, sales, manager].map(person => ({ ...person, active: true }));
const code = value => ({ code: value });
let repository;
let actions;
let notify;
let removed;

const create = ({ ownerId, requestRef, ...data }) => repository.createIfAbsent({ ownerId, requestRef }, data);
const stored = id => repository.findById(id);

beforeEach(() => {
  repository = createSellRequestRepository({ requests: fakeSellRequestCollection() });
  notify = jest.fn();
  removed = [];
  const media = { remove: async ({ id }) => { removed.push(id); } };
  actions = createStaffSellRequestActions({
    sellRequests: repository, notify, now: () => Date.parse('2026-12-30T04:00:00.000Z'), customers: { namesOf: async () => new Map() },
    staff: { findById: async id => people.find(person => person.id === id) ?? { id, name: 'Đã nghỉ', roles: ['DELIVERY_STAFF'], active: false } },
    handoverMedia: media, handoverPageMedia: media,
  });
});

describe('taking the job', () => {
  test('of two people claiming at once only the first gets it, with an empty draft', async () => {
    const { id } = await create(awaitingRecord());
    const results = await Promise.allSettled([delivery, otherDelivery].map(actor => actions.claimHandover(actor, id, { version: 1 })));
    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    expect(results[1].reason).toMatchObject({ code: 'SELL_REQUEST_STATE_CONFLICT', statusCode: 409 });
    const { handover, assignee, contract, history } = await stored(id);
    expect([handover.handler.id, assignee.id, contract.handler.id]).toEqual(['delivery-1', 'inspector-1', 'sales-1']);
    expect(Object.values(handover.draft).every(value => value === null)).toBe(true);
    expect(history.at(-1)).toMatchObject({ action: 'CLAIM_HANDOVER', actorRole: 'DELIVERY_STAFF' });
    await expect(actions.claimHandover(manager, id, { version: 2 })).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
  });

  test('sales and inspectors cannot, and other states are not ready', async () => {
    const { id } = await create(awaitingRecord());
    for (const actor of [sales, inspector]) await expect(actions.claimHandover(actor, id, { version: 1 })).rejects.toMatchObject(code('FORBIDDEN'));
    const early = await create({ ...signedRecord(), requestRef: 'early', input: { assessmentId: 'a2' } });
    await expect(actions.claimHandover(delivery, early.id, { version: 1 })).rejects.toMatchObject(code('SELL_REQUEST_NOT_FOUND'));
    await expect(actions.claimHandover(manager, early.id, { version: 1 })).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
  });

  test('a manager passes it on with the draft kept', async () => {
    const { id } = await create(readyRecord());
    await expect(actions.reassignHandover(delivery, id, { version: 1, assigneeId: 'delivery-2' })).rejects.toMatchObject(code('FORBIDDEN'));
    for (const assigneeId of ['delivery-1', 'sales-1', 'gone']) {
      await expect(actions.reassignHandover(manager, id, { version: 1, assigneeId })).rejects.toMatchObject(code('VALIDATION_ERROR'));
    }
    await actions.reassignHandover(manager, id, { version: 1, assigneeId: 'delivery-2' });
    const record = await stored(id);
    expect(record).toMatchObject({ status: 'AWAITING_HANDOVER', handover: { handler: { id: 'delivery-2' }, draft: handoverContent } });
    expect(record.history.at(-1).detail).toEqual({ previousAssignee: 'Giao nhận', assignee: 'Giao nhận Hai' });
    await expect(actions.saveHandover(delivery, id, { version: 2, content: {} })).rejects.toMatchObject(code('FORBIDDEN'));
    await actions.saveHandover(otherDelivery, id, { version: 2, content: handoverContent });
  });

  test('a manager may hand it to someone before anybody claimed it', async () => {
    const { id } = await create(awaitingRecord());
    await expect(actions.saveHandover(manager, id, { version: 1, content: {} })).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
    await actions.reassignHandover(manager, id, { version: 1, assigneeId: 'delivery-1' });
    expect((await stored(id)).handover).toMatchObject({ handler: { id: 'delivery-1' }, versions: [] });
  });
});

describe('writing and sending', () => {
  test('changing the words drops the signed pages, saving the same words keeps them', async () => {
    const { id } = await create(readyRecord());
    await actions.saveHandover(delivery, id, { version: 1, content: handoverContent });
    expect((await stored(id)).handover.pages).toHaveLength(1);
    const { handover } = await actions.saveHandover(delivery, id, { version: 2, content: { ...handoverContent, mileage: 42011 } });
    expect(handover).toMatchObject({ pages: [], draft: { mileage: 42011 } });
    expect(handover.photos).toHaveLength(6);
    expect(removed).toEqual(['hpage-1']);
    await expect(actions.submitHandover(delivery, id, { version: 3 })).rejects.toMatchObject({ code: 'HANDOVER_PHOTOS_REQUIRED', errors: ['SIGNED_PAGES'] });
  });

  test('a sent version is fixed, and a refused one comes back as a draft to sign again', async () => {
    const { id } = await create(readyRecord());
    expect((await actions.submitHandover(delivery, id, { version: 1 })).status).toBe('HANDOVER_REVIEW');
    await expect(actions.saveHandover(delivery, id, { version: 2, content: {} })).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
    await expect(actions.rejectHandover(manager, id, { version: 2, reason: ' ' })).rejects.toMatchObject(code('REASON_REQUIRED'));
    await actions.rejectHandover(manager, id, { version: 2, reason: 'Ảnh mờ' });
    await actions.saveHandover(delivery, id, { version: 3, content: { ...handoverContent, keyCount: 1 } });
    const { status, handover } = await stored(id);
    expect(status).toBe('AWAITING_HANDOVER');
    expect(handover.versions).toMatchObject([{ version: 1, status: 'REJECTED', reason: 'Ảnh mờ', content: { keyCount: 2 }, pages: [{ id: 'hpage-1' }] }]);
    expect(handover).toMatchObject({ draft: { keyCount: 1 }, pages: [] });
    expect(handover.photos).toHaveLength(6);
    expect(removed).toEqual([]);
  });
});

describe('the manager decides', () => {
  test('approves a matching record; the consignment starts and the customer is told', async () => {
    const { id } = await create(reviewRecord({ plate: '30a 00001', mileage: 10 }));
    const view = await actions.get(manager, id);
    expect(view.handover.comparison.map(({ result }) => result)).toEqual(['MATCH', 'MATCH', 'MATCH', 'LOWER']);
    await actions.approveHandover(manager, id, { version: 1 });
    expect(await stored(id)).toMatchObject({ status: 'CONSIGNMENT_ACTIVE', handover: { versions: [{ status: 'APPROVED', decidedBy: { id: 'manager-1' }, decidedAt: '2026-12-30T04:00:00.000Z' }] } });
    expect(notify.mock.calls.map(([job]) => job.event)).toEqual(['HANDOVER_APPROVED']);
  });

  test('cannot approve another car, their own record, or as delivery staff', async () => {
    const { id } = await create(reviewRecord({ vin: 'TESTVN00000009999' }));
    await expect(actions.approveHandover(delivery, id, { version: 1 })).rejects.toMatchObject(code('FORBIDDEN'));
    await expect(actions.approveHandover(manager, id, { version: 1 })).rejects.toMatchObject({ code: 'HANDOVER_MISMATCH', statusCode: 409, errors: ['vin'] });
    const own = await create({ ...reviewRecord({}, { submittedBy: { id: 'manager-1' } }), requestRef: 'own', input: { assessmentId: 'a2' } });
    await expect(actions.approveHandover(manager, own.id, { version: 1 })).rejects.toMatchObject(code('SELF_APPROVAL_NOT_ALLOWED'));
    await actions.approveHandover(otherManager, own.id, { version: 1 });
    expect((await stored(id)).status).toBe('HANDOVER_REVIEW');
  });

  test('money cannot be voided under review; after approval it can, and paying again needs no new record', async () => {
    const { id } = await create(reviewRecord());
    await expect(actions.voidPayment(manager, id, { version: 1, reason: 'x' })).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
    await actions.approveHandover(manager, id, { version: 1 });
    await actions.voidPayment(manager, id, { version: 2, reason: 'Ghi nhầm' });
    await actions.recordPayment(sales, id, { version: 3, amountVnd: 7000000, method: 'CASH', receivedOn: '2026-12-30' });
    expect((await stored(id)).status).toBe('CONSIGNMENT_ACTIVE');
  });

  test('voiding while waiting for the car keeps the job and the draft', async () => {
    const { id } = await create(readyRecord());
    await actions.voidPayment(manager, id, { version: 1, reason: 'Ghi nhầm' });
    await actions.recordPayment(sales, id, { version: 2, amountVnd: 7000000, method: 'CASH', receivedOn: '2026-12-30' });
    expect(await stored(id)).toMatchObject({ status: 'AWAITING_HANDOVER', handover: { handler: { id: 'delivery-1' }, draft: handoverContent } });
  });
});

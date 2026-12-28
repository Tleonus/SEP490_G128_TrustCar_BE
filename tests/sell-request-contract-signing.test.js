import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { createStaffSellRequestActions } from '../src/helpers/sell_requests/usecases/staffActions.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { fakeSellRequestCollection } from './helpers/fakeSellRequests.js';
import { approvedRecord, signedRecord } from './helpers/contractRecords.js';

const sales = { id: 'sales-1', name: 'Bán hàng', roles: ['SALES_STAFF'] };
const otherSales = { id: 'sales-2', name: 'Bán hàng Hai', roles: ['SALES_STAFF'] };
const inspector = { id: 'inspector-1', name: 'Kiểm định Một', roles: ['INSPECTOR_STAFF'] };
const manager = { id: 'manager-1', name: 'Quản lý', roles: ['MANAGER'] };
const code = value => ({ code: value });
const bytes = Buffer.from('png');
const transfer = { amountVnd: 7000000, method: 'TRANSFER', receivedOn: '2026-12-30', reference: 'FT01' };
let repository;
let actions;
let notify;
let files;

const create = ({ ownerId, requestRef, ...data }) => repository.createIfAbsent({ ownerId, requestRef }, data);
const stored = id => repository.findById(id);

beforeEach(() => {
  repository = createSellRequestRepository({ requests: fakeSellRequestCollection() });
  notify = jest.fn();
  files = new Set(['page-1']);
  actions = createStaffSellRequestActions({
    sellRequests: repository, notify, now: () => Date.parse('2026-12-30T04:00:00.000Z'), customers: { namesOf: async () => new Map() },
    contractMedia: {
      put: async id => { files.add(id); return { publicId: `private/${id}`, format: 'png' }; },
      read: async ({ id }) => ({ bytes: Buffer.from(id), contentType: 'image/png' }), remove: async ({ id }) => { files.delete(id); },
    },
  });
});

describe('signed pages', () => {
  test('are added and removed without a history entry, and hide where they are stored', async () => {
    const { id } = await create(approvedRecord());
    const added = await actions.addContractPage(sales, id, { version: 1, bytes });
    expect(added.contract.pages).toEqual([{ id: 'page-1' }, { id: expect.any(String) }]);
    await actions.removeContractPage(sales, id, 'page-1', { version: 2 });
    const record = await stored(id);
    expect(record.contract.pages).toHaveLength(1);
    expect(record.history).toHaveLength(approvedRecord().history.length);
    expect([...files]).toEqual([record.contract.pages[0].id]);
    await expect(actions.removeContractPage(sales, id, 'page-1', { version: 3 })).rejects.toMatchObject(code('SELL_REQUEST_NOT_FOUND'));
  });

  test('a page that lost the race is deleted again', async () => {
    const { id } = await create(approvedRecord());
    const results = await Promise.allSettled([1, 2].map(() => actions.addContractPage(sales, id, { version: 1, bytes })));
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(files.size).toBe(2);
  });

  test('only the handler and managers read or change them, and never after signing', async () => {
    const { id } = await create(approvedRecord());
    for (const actor of [otherSales, inspector]) {
      await expect(actions.readContractPage(actor, id, 'page-1')).rejects.toMatchObject(code('FORBIDDEN'));
      await expect(actions.addContractPage(actor, id, { version: 1, bytes })).rejects.toMatchObject(code('FORBIDDEN'));
    }
    for (const actor of [sales, manager]) expect((await actions.readContractPage(actor, id, 'page-1')).bytes.toString()).toBe('page-1');
    await actions.signContract(sales, id, { version: 1, contractVersion: 1, signedOn: '2026-12-30' });
    await expect(actions.addContractPage(manager, id, { version: 2, bytes })).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
  });

  test('ten pages at most, checked before the file is stored', async () => {
    const record = approvedRecord();
    record.contract.pages = Array.from({ length: 10 }, (_, index) => ({ id: `p${index}` }));
    const { id } = await create(record);
    await expect(actions.addContractPage(sales, id, { version: 1, bytes })).rejects.toMatchObject(code('VALIDATION_ERROR'));
    expect(files.size).toBe(1);
  });
});

describe('signing and paying', () => {
  test('signs the approved version', async () => {
    const { id } = await create(approvedRecord());
    await expect(actions.signContract(sales, id, { version: 1, contractVersion: 2, signedOn: '2026-12-30' })).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
    await expect(actions.signContract(sales, id, { version: 1, contractVersion: 1, signedOn: '2026-12-31' })).rejects.toMatchObject(code('VALIDATION_ERROR'));
    await actions.signContract(sales, id, { version: 1, contractVersion: 1, signedOn: '2026-12-30' });
    expect(await stored(id)).toMatchObject({ status: 'CONTRACT_SIGNED', contract: { signature: { version: 1, signedOn: '2026-12-30', by: { id: 'sales-1' } } } });
  });

  test.each([['AT_SHOWROOM', 'AWAITING_HANDOVER'], ['WITH_CUSTOMER', 'CONSIGNMENT_ACTIVE']])('a car %s goes to %s once paid', async (location, status) => {
    const { id } = await create(signedRecord({ location }));
    await expect(actions.recordPayment(sales, id, { version: 1, ...transfer, amountVnd: 1 })).rejects.toMatchObject(code('PAYMENT_AMOUNT_MISMATCH'));
    await expect(actions.recordPayment(otherSales, id, { version: 1, ...transfer })).rejects.toMatchObject(code('FORBIDDEN'));
    await actions.recordPayment(sales, id, { version: 1, ...transfer });
    const record = await stored(id);
    expect(record).toMatchObject({ status, payments: [{ amountVnd: 7000000, reference: 'FT01', recordedBy: { id: 'sales-1' } }] });
    expect(JSON.stringify(record.history.at(-1))).not.toMatch(/7000000|FT01/);
    await expect(actions.recordPayment(sales, id, { version: 2, ...transfer })).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
  });

  test('two clicks record the money once', async () => {
    const { id } = await create(signedRecord());
    const results = await Promise.allSettled([1, 2].map(() => actions.recordPayment(sales, id, { version: 1, ...transfer })));
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await stored(id)).payments).toHaveLength(1);
  });

  test('a manager voids a wrong entry, it stays listed, and the right one follows', async () => {
    const { id } = await create(signedRecord());
    await actions.recordPayment(sales, id, { version: 1, ...transfer });
    await expect(actions.voidPayment(sales, id, { version: 2, reason: 'x' })).rejects.toMatchObject(code('FORBIDDEN'));
    await expect(actions.voidPayment(manager, id, { version: 2 })).rejects.toMatchObject(code('REASON_REQUIRED'));
    await actions.voidPayment(manager, id, { version: 2, reason: 'Ghi nhầm hồ sơ' });
    expect(await stored(id)).toMatchObject({ status: 'CONTRACT_SIGNED', payments: [{ voidedBy: { id: 'manager-1' }, voidReason: 'Ghi nhầm hồ sơ' }] });
    await actions.recordPayment(sales, id, { version: 3, ...transfer, method: 'CASH', reference: null });
    const { payments } = await stored(id);
    expect(payments).toHaveLength(2);
    expect(payments[1]).toMatchObject({ method: 'CASH', reference: null, voidedAt: null });
    expect(notify.mock.calls.map(([job]) => job.event)).toEqual(['PAYMENT_RECORDED', 'PAYMENT_VOIDED', 'PAYMENT_RECORDED']);
  });
});

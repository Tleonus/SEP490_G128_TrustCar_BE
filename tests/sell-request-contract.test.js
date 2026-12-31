import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { createStaffSellRequestActions } from '../src/helpers/sell_requests/usecases/staffActions.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { fakeSellRequestCollection, offeredRecord } from './helpers/fakeSellRequests.js';
import { approvedRecord, consignedRecord, contractTerms, showroom, signedRecord } from './helpers/contractRecords.js';

const sales = { id: 'sales-1', name: 'Bán hàng', roles: ['SALES_STAFF'] };
const otherSales = { id: 'sales-2', name: 'Bán hàng Hai', roles: ['SALES_STAFF'] };
const inspector = { id: 'inspector-1', name: 'Kiểm định Một', roles: ['INSPECTOR_STAFF'] };
const manager = { id: 'manager-1', name: 'Quản lý', roles: ['MANAGER'] };
const otherManager = { id: 'manager-2', name: 'Quản lý Hai', roles: ['MANAGER'] };
const people = Object.fromEntries([sales, otherSales, inspector, manager].map(item => [item.id, { ...item, active: true }]));
const code = value => ({ code: value });
let repository;
let actions;
let notify;
let removed;
let settings;

const create = ({ ownerId, requestRef, ...data }) => repository.createIfAbsent({ ownerId, requestRef }, data);
const stored = id => repository.findById(id);

beforeEach(() => {
  repository = createSellRequestRepository({ requests: fakeSellRequestCollection() });
  notify = jest.fn();
  removed = [];
  settings = showroom;
  actions = createStaffSellRequestActions({
    sellRequests: repository, notify, now: () => Date.parse('2026-12-30T03:00:00.000Z'),
    staff: { findById: async id => (id === 'locked' ? { ...otherSales, active: false } : people[id] ?? null) },
    customers: { namesOf: async () => new Map([['customer-1', 'Khách Một']]) }, showroom: async () => settings,
    contractMedia: { remove: async page => { removed.push(page.id); } },
  });
});

const claimed = async () => {
  const { id } = await create(consignedRecord());
  await actions.claimContract(sales, id, { version: 1 });
  return id;
};
const submitted = async (actor = sales) => {
  const id = await claimed();
  await actions.submitContract(actor, id, { version: 2, terms: contractTerms });
  return id;
};

describe('claiming and writing', () => {
  test('the first salesperson gets the contract, prefilled, and the inspector keeps the request', async () => {
    const { id } = await create(consignedRecord());
    const results = await Promise.allSettled([sales, otherSales].map(actor => actions.claimContract(actor, id, { version: 1 })));
    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    expect(results[1].reason).toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
    const record = await stored(id);
    expect(record).toMatchObject({
      status: 'CONSIGNMENT_REQUESTED', assignee: { id: 'inspector-1' },
      contract: { handler: { id: 'sales-1' }, versions: [], draft: { ownerName: 'Khách Một', ownerPhone: '0900000001', make: 'Mazda', mileage: 42000, durationDays: 90 } },
    });
    expect(record.history.at(-1)).toMatchObject({ action: 'CLAIM_CONTRACT', actorRole: 'SALES_STAFF' });
    await expect(actions.claimContract(otherSales, id, { version: 2 })).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
  });

  test('inspectors and other salespeople cannot act on it', async () => {
    const { id } = await create(consignedRecord());
    await expect(actions.claimContract(inspector, id, { version: 1 })).rejects.toMatchObject(code('FORBIDDEN'));
    await actions.claimContract(sales, id, { version: 1 });
    for (const actor of [inspector, otherSales]) {
      for (const run of [
        () => actions.saveContract(actor, id, { version: 2, terms: {} }), () => actions.submitContract(actor, id, { version: 2, terms: contractTerms }),
        () => actions.reassignContract(actor, id, { version: 2, assigneeId: 'sales-2' }), () => actions.printContract(actor, id),
        () => actions.stopContract(actor, id, { version: 2, reason: 'x' }),
      ]) await expect(run()).rejects.toMatchObject(code('FORBIDDEN'));
    }
    expect((await stored(id)).version).toBe(2);
  });

  test('only a consignment can be claimed, and a contract must be claimed before it is written', async () => {
    const offered = await create(offeredRecord());
    await expect(actions.claimContract(sales, offered.id, { version: 1 })).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
    const { id } = await create(consignedRecord({ requestRef: 'ref-2', input: { assessmentId: 'assessment-2', contactPhone: '0900000001' } }));
    await expect(actions.saveContract(manager, id, { version: 1, terms: {} })).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
  });

  test('a refused submission keeps the draft and names the fields', async () => {
    const id = await claimed();
    await actions.saveContract(sales, id, { version: 2, terms: { plate: '30a-000.01' } });
    await expect(actions.submitContract(sales, id, { version: 3, terms: { ...contractTerms, vin: '' } }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', errors: ['vin'] });
    expect(await stored(id)).toMatchObject({ status: 'CONSIGNMENT_REQUESTED', version: 3, contract: { draft: { plate: '30A-000.01' }, versions: [] } });
  });

  test('a sent version keeps the showroom details of that moment', async () => {
    const id = await submitted();
    settings = { name: 'Tên mới', address: 'x', phone: 'y' };
    expect(await stored(id)).toMatchObject({
      status: 'CONTRACT_REVIEW', contract: { versions: [{ version: 1, status: 'PENDING', terms: contractTerms, showroom, submittedBy: { id: 'sales-1' } }] },
    });
    await expect(actions.saveContract(sales, id, { version: 3, terms: {} })).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
  });

  test('a manager hands the contract over without touching the draft', async () => {
    const id = await claimed();
    for (const assigneeId of ['sales-1', 'inspector-1', 'locked', 'nobody']) {
      await expect(actions.reassignContract(manager, id, { version: 2, assigneeId })).rejects.toMatchObject(code('VALIDATION_ERROR'));
    }
    const before = (await stored(id)).contract;
    await actions.reassignContract(manager, id, { version: 2, assigneeId: 'sales-2' });
    expect(await stored(id)).toMatchObject({ status: 'CONSIGNMENT_REQUESTED', contract: { ...before, handler: { id: 'sales-2' } } });
    await expect(actions.saveContract(sales, id, { version: 3, terms: {} })).rejects.toMatchObject(code('FORBIDDEN'));
  });

  test('a manager can assign a contract nobody claimed', async () => {
    const { id } = await create(consignedRecord());
    await actions.reassignContract(manager, id, { version: 1, assigneeId: 'sales-2' });
    expect((await stored(id)).contract).toMatchObject({ handler: { id: 'sales-2' }, draft: { ownerName: 'Khách Một' }, versions: [] });
  });

  test('the list finds my contracts', async () => {
    const id = await claimed();
    const mine = actor => actions.list(actor, { contractMine: true, page: 1, limit: 20 });
    expect((await mine(sales)).items).toEqual([expect.objectContaining({ id, contractHandler: { id: 'sales-1', name: 'Bán hàng' } })]);
    expect((await mine(otherSales)).total).toBe(0);
  });
});

describe('the Manager decides', () => {
  test('refuses with a reason, then approves the next version', async () => {
    const id = await submitted();
    await expect(actions.rejectContract(manager, id, { version: 3, reason: ' ' })).rejects.toMatchObject(code('REASON_REQUIRED'));
    await expect(actions.approveContract(sales, id, { version: 3 })).rejects.toMatchObject(code('FORBIDDEN'));
    await actions.rejectContract(manager, id, { version: 3, reason: 'Phí quá thấp' });
    expect(await stored(id)).toMatchObject({ status: 'CONSIGNMENT_REQUESTED', contract: { draft: contractTerms, versions: [{ status: 'REJECTED', reason: 'Phí quá thấp' }] } });
    expect(notify).not.toHaveBeenCalled();
    await actions.submitContract(sales, id, { version: 4, terms: { ...contractTerms, feeVnd: 20000000 } });
    await actions.approveContract(manager, id, { version: 5 });
    const record = await stored(id);
    expect(record.status).toBe('CONTRACT_APPROVED');
    expect(record.contract.versions).toMatchObject([
      { version: 1, status: 'REJECTED', terms: { feeVnd: 15000000 } },
      { version: 2, status: 'APPROVED', terms: { feeVnd: 20000000 }, decidedBy: { id: 'manager-1' }, decidedAt: '2026-12-30T03:00:00.000Z' },
    ]);
    expect(notify.mock.calls.map(([job]) => job.event)).toEqual(['CONTRACT_APPROVED']);
  });

  test('a manager who sent the version cannot approve it, also after handing it over', async () => {
    const id = await submitted(manager);
    await actions.reassignContract(manager, id, { version: 3, assigneeId: 'sales-2' });
    await expect(actions.approveContract(manager, id, { version: 4 })).rejects.toMatchObject(code('SELF_APPROVAL_NOT_ALLOWED'));
    await expect(actions.approveContract(otherManager, id, { version: 4 })).resolves.toMatchObject({ status: 'CONTRACT_APPROVED' });
  });

  test('a version sent before the stricter rules is still approved and printed', async () => {
    const old = approvedRecord({ vin: '123', plate: 'ABC', year: 1975, minPriceVnd: 9000000 });
    old.contract.versions[0].status = 'PENDING';
    const { id } = await create({ ...old, status: 'CONTRACT_REVIEW' });
    await actions.approveContract(otherManager, id, { version: 1 });
    expect(await actions.printContract(sales, id)).toMatchObject({ terms: { vin: '123', plate: 'ABC', year: 1975 } });
  });

  test('only an approved version prints, and reopening withdraws it with its pages', async () => {
    const pending = await submitted();
    await expect(actions.printContract(sales, pending)).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
    const { id, code: requestCode } = await create(approvedRecord({}, { requestRef: 'ref-2', input: { assessmentId: 'assessment-2', contactPhone: '0900000001' } }));
    expect(await actions.printContract(sales, id)).toEqual({ code: requestCode, version: 1, terms: contractTerms, showroom, approvedAt: '2026-12-30T02:00:00.000Z' });
    await expect(actions.reopenContract(sales, id, { version: 1 })).rejects.toMatchObject(code('REASON_REQUIRED'));
    await actions.reopenContract(sales, id, { version: 1, reason: 'Sai biển số' });
    expect(await stored(id)).toMatchObject({ status: 'CONSIGNMENT_REQUESTED', contract: { pages: [], versions: [{ status: 'REOPENED', decidedBy: { id: 'manager-1' } }] } });
    expect(removed).toEqual(['page-1']);
    await expect(actions.printContract(sales, id)).rejects.toMatchObject(code('SELL_REQUEST_STATE_CONFLICT'));
  });
});

describe('stopping', () => {
  test('the handler stops before signing, with a reason the customer reads', async () => {
    const id = await submitted();
    await expect(actions.stopContract(sales, id, { version: 3 })).rejects.toMatchObject(code('REASON_REQUIRED'));
    await actions.stopContract(sales, id, { version: 3, reason: 'Khách đổi ý' });
    expect(await stored(id)).toMatchObject({ status: 'RETURNED', closedReason: 'Khách đổi ý' });
    expect(notify.mock.calls.map(([job]) => job.event)).toEqual(['RETURNED']);
  });

  test('after signing only a manager stops, and not while money is recorded', async () => {
    const { id } = await create(signedRecord());
    await expect(actions.stopContract(sales, id, { version: 1, reason: 'x' })).rejects.toMatchObject(code('FORBIDDEN'));
    await actions.stopContract(manager, id, { version: 1, reason: 'Hai bên thống nhất' });
    expect((await stored(id)).status).toBe('RETURNED');
    const paid = await create(signedRecord({}, { status: 'AWAITING_HANDOVER', requestRef: 'ref-2', input: { assessmentId: 'assessment-2', contactPhone: '0900000001' } }));
    await expect(actions.stopContract(manager, paid.id, { version: 1, reason: 'x' })).rejects.toMatchObject(code('CONTRACT_ALREADY_SIGNED'));
  });
});

describe('who sees the contract', () => {
  test('terms, scans and reasons stay with the handler and managers', async () => {
    const id = await submitted();
    await actions.rejectContract(manager, id, { version: 3, reason: 'Phí quá thấp' });
    for (const actor of [sales, manager]) {
      const detail = await actions.get(actor, id);
      expect(detail.contract).toMatchObject({ draft: contractTerms, versions: [{ reason: 'Phí quá thấp' }], payments: [] });
      expect(detail.history.at(-1).reason).toBe('Phí quá thấp');
    }
    for (const actor of [otherSales, inspector]) {
      const detail = await actions.get(actor, id);
      expect(detail).toMatchObject({ contract: null, contractHandler: { id: 'sales-1' }, status: 'CONSIGNMENT_REQUESTED' });
      expect(detail.history.at(-1)).toMatchObject({ action: 'REJECT_CONTRACT', reason: null, detail: null });
      expect(JSON.stringify(detail)).not.toMatch(/Phí quá thấp|30A-000|15000000/);
    }
  });
});

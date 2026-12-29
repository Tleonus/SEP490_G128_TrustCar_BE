import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { createStaffSellRequestActions } from '../src/helpers/sell_requests/usecases/staffActions.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { fakeSellRequestCollection, quotedRecord, reviewedChecklist, sellRequestRecord } from './helpers/fakeSellRequests.js';

const inspector = { id: 'inspector-1', name: 'Kiểm định Một', roles: ['INSPECTOR_STAFF'] };
const otherInspector = { id: 'inspector-2', name: 'Kiểm định Hai', roles: ['INSPECTOR_STAFF'] };
const manager = { id: 'manager-1', name: 'Quản lý', roles: ['MANAGER'] };
const sales = { id: 'sales-1', name: 'Bán hàng', roles: ['SALES_STAFF'] };
const range = { minVnd: 410000000, maxVnd: 440000000 };
const conflict = { code: 'SELL_REQUEST_STATE_CONFLICT', statusCode: 409 };
const forbidden = { code: 'FORBIDDEN', statusCode: 403 };
const invalid = { code: 'VALIDATION_ERROR', statusCode: 422 };
const people = {
  'inspector-2': { ...otherInspector, active: true }, 'manager-1': { ...manager, active: true },
  'sales-1': { ...sales, active: true }, locked: { ...otherInspector, id: 'locked', active: false },
};
let repository;
let actions;
let notify;

const create = ({ ownerId, requestRef, ...data }) => repository.createIfAbsent({ ownerId, requestRef }, data);
const inReview = () => create(sellRequestRecord({ status: 'IN_REVIEW', assignee: { id: inspector.id, name: inspector.name } }));

beforeEach(() => {
  repository = createSellRequestRepository({ requests: fakeSellRequestCollection() });
  notify = jest.fn();
  actions = createStaffSellRequestActions({
    sellRequests: repository, notify, now: () => Date.parse('2026-12-28T03:00:00.000Z'),
    staff: { findById: async id => people[id] ?? null },
    customers: { namesOf: async () => new Map([['customer-1', 'Khách Một']]) },
    media: { read: async item => ({ bytes: Buffer.from(item.publicId), contentType: 'image/png' }) },
  });
});

describe('staff reading', () => {
  test('sees contact, labelled answers, photos and the suggestion, without storage references', async () => {
    const record = await create(sellRequestRecord());
    const detail = await actions.get(sales, record.id);
    expect(detail).toMatchObject({
      customerName: 'Khách Một', contactPhone: '0900000001', desiredPriceVnd: 500000000,
      suggestion: { range: { minVnd: 400000001, maxVnd: 450000001 }, policyVersion: 'secret-policy' },
      assessment: { evidence: [{ id: 'photo-1', fieldId: 'front', label: 'Ảnh đầu xe' }] },
    });
    expect(detail.assessment.answers.slice(0, 2)).toEqual([
      { id: 'make', label: 'Hãng xe', value: 'Mazda' }, { id: 'engine', label: 'Động cơ', value: 'Tốt' },
    ]);
    expect(JSON.stringify(detail)).not.toContain('private/photo-1');
    expect((await actions.readEvidence(sales, record.id, 'photo-1')).contentType).toBe('image/png');
    await expect(actions.readEvidence(sales, record.id, 'other')).rejects.toMatchObject({ statusCode: 404 });
    await expect(actions.get(sales, 'nothing')).rejects.toMatchObject({ code: 'SELL_REQUEST_NOT_FOUND' });
  });

  test('says there is no suggestion, and still lists when names cannot be read', async () => {
    await create(sellRequestRecord({ valuationSnapshot: null, assignee: { id: inspector.id, name: inspector.name } }));
    const all = await actions.list(sales, { page: 1, limit: 20 });
    expect(all).toMatchObject({ total: 1, items: [{ customerName: 'Khách Một', assignee: { id: inspector.id } }] });
    expect((await actions.get(sales, all.items[0].id)).suggestion).toBeNull();
    expect((await actions.list(otherInspector, { mine: true, page: 1, limit: 20 })).total).toBe(0);
    expect((await actions.list(inspector, { mine: true, page: 1, limit: 20 })).total).toBe(1);
    actions = createStaffSellRequestActions({ sellRequests: repository, customers: { namesOf: async () => { throw new Error('down'); } } });
    expect((await actions.list(sales, { page: 1, limit: 20 })).items[0].customerName).toBeNull();
  });
});

describe('claiming', () => {
  test('one of two inspectors gets the request with a checklist and the suggested range', async () => {
    const record = await create(sellRequestRecord());
    const results = await Promise.allSettled([
      actions.claim(inspector, record.id, { version: 1 }), actions.claim(otherInspector, record.id, { version: 1 }),
    ]);
    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(item => item.status === 'rejected').reason).toMatchObject(conflict);
    const winner = results.find(item => item.status === 'fulfilled').value;
    expect(winner).toMatchObject({
      status: 'IN_REVIEW', draft: { checklist: [{ id: 'front', label: 'Ảnh đầu xe', result: null, note: null }], range: { minVnd: 400000001 } },
      history: [expect.anything(), expect.objectContaining({ action: 'CLAIM', actorName: winner.assignee.name, actorRole: 'INSPECTOR_STAFF' })],
    });
    await expect(actions.claim(manager, record.id, { version: 2 })).rejects.toMatchObject(conflict);
  });
});

test('a suggestion starting at zero is not copied into the draft', async () => {
  const record = await create(sellRequestRecord({ valuationSnapshot: { range: { minVnd: 0, maxVnd: 5 } } }));
  expect((await actions.claim(inspector, record.id, { version: 1 })).draft.range).toEqual({ minVnd: null, maxVnd: null });
});

describe('reviewing and quoting', () => {
  test('saves a partial draft with added items, without telling the customer', async () => {
    const record = await inReview();
    const checklist = [{ id: 'ENGINE', label: 'Động cơ', result: null }, { id: 'extra', label: 'Lốp', result: 'NEEDS_VISIT' }];
    const saved = await actions.saveReview(inspector, record.id, { version: 1, checklist, note: 'xem lại', range: { minVnd: 1 } });
    expect(saved).toMatchObject({ status: 'IN_REVIEW', version: 2, draft: { checklist, note: 'xem lại', range: { minVnd: 1, maxVnd: null } } });
    expect(notify).not.toHaveBeenCalled();
  });

  test('sends version 1, then version 2, keeping the first unchanged', async () => {
    const record = await inReview();
    const first = await actions.quote(inspector, record.id, { version: 1, checklist: reviewedChecklist, range, note: 'tốt' });
    expect(first).toMatchObject({ status: 'QUOTED', draft: null, quotes: [{ version: 1, range, quotedBy: { id: inspector.id } }] });
    const second = await actions.quote(manager, record.id, { version: 2, checklist: reviewedChecklist, range: { minVnd: 10000000, maxVnd: 20000000 } });
    expect(second.quotes).toEqual([first.quotes[0], expect.objectContaining({ version: 2, range: { minVnd: 10000000, maxVnd: 20000000 } })]);
    expect(notify.mock.calls.map(([job]) => job.event)).toEqual(['QUOTED', 'QUOTED']);
    await expect(actions.saveReview(inspector, record.id, { version: 3, checklist: [] })).rejects.toMatchObject(conflict);
  });

  test.each([
    ['an empty checklist', { checklist: [] }], ['a missing result', { checklist: [{ id: 'front', label: 'Ảnh đầu xe' }] }],
    ['a photo left out', { checklist: [{ id: 'ENGINE', label: 'Động cơ', result: 'PASS' }] }],
    ['a failed item without a note', { checklist: [{ id: 'front', label: 'Ảnh đầu xe', result: 'FAIL' }] }],
    ['a missing price', { range: { minVnd: 410000000 } }], ['reversed prices', { range: { minVnd: 440000000, maxVnd: 410000000 } }],
  ])('does not send with %s', async (_name, change) => {
    const record = await inReview();
    await expect(actions.quote(inspector, record.id, { version: 1, checklist: reviewedChecklist, range, ...change })).rejects.toMatchObject(invalid);
    expect(await repository.findById(record.id)).toEqual(record);
    expect(notify).not.toHaveBeenCalled();
  });

  test('stops at 20 quotes', async () => {
    const record = await create(quotedRecord({ quotes: [{ ...quotedRecord().quotes[0], version: 20 }] }));
    await expect(actions.quote(inspector, record.id, { version: 1, checklist: reviewedChecklist, range })).rejects.toMatchObject(invalid);
  });

  test('rejects only with a reason', async () => {
    const record = await inReview();
    await expect(actions.reject(inspector, record.id, { version: 1, reason: ' ' })).rejects.toMatchObject({ code: 'REASON_REQUIRED', statusCode: 422 });
    expect(await repository.findById(record.id)).toEqual(record);
    expect(await actions.reject(inspector, record.id, { version: 1, reason: 'Xe ngập nước' }))
      .toMatchObject({ status: 'REJECTED', closedReason: 'Xe ngập nước' });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ event: 'REJECTED' }));
    await expect(actions.reassign(manager, record.id, { version: 2, assigneeId: 'inspector-2' })).rejects.toMatchObject(conflict);
  });

  test('an old copy never overwrites newer data', async () => {
    const record = await inReview();
    await actions.saveReview(manager, record.id, { version: 1, checklist: [] });
    await expect(actions.quote(inspector, record.id, { version: 1, checklist: reviewedChecklist, range })).rejects.toMatchObject(conflict);
  });
});

describe('permissions', () => {
  const input = { version: 1, checklist: reviewedChecklist, range, reason: 'x', assigneeId: 'inspector-2' };

  test.each([
    ['another inspector', otherInspector, ['saveReview', 'quote', 'reject', 'reassign']],
    ['sales', sales, ['claim', 'saveReview', 'quote', 'reject', 'reassign']],
    ['the assignee', inspector, ['reassign']],
  ])('%s cannot act beyond their role', async (_name, actor, methods) => {
    const record = await inReview();
    for (const method of methods) await expect(actions[method](actor, record.id, input)).rejects.toMatchObject(forbidden);
    expect(await repository.findById(record.id)).toEqual(record);
  });

  test.each(['saveReview', 'quote', 'reject'])('a manager can %s on any request', async method => {
    const record = await inReview();
    await expect(actions[method](manager, record.id, input)).resolves.toMatchObject({ version: 2 });
  });
});

describe('handing over', () => {
  test.each(['IN_REVIEW', 'QUOTED', 'VISIT_SCHEDULED'])('keeps state and draft from %s', async status => {
    const draft = { checklist: reviewedChecklist, note: null, range };
    const record = await create(quotedRecord({ status, draft }));
    const result = await actions.reassign(manager, record.id, { version: 1, assigneeId: 'inspector-2' });
    expect(result).toMatchObject({ status, draft, assignee: { id: 'inspector-2', name: 'Kiểm định Hai' } });
    expect(result.history.at(-1)).toMatchObject({ action: 'REASSIGN', detail: { previousAssignee: 'Kiểm định Một', assignee: 'Kiểm định Hai' } });
  });

  test.each(['sales-1', 'locked', 'unknown', 'inspector-1'])('refuses %s', async assigneeId => {
    const record = await inReview();
    await expect(actions.reassign(manager, record.id, { version: 1, assigneeId })).rejects.toMatchObject(invalid);
    expect(await repository.findById(record.id)).toEqual(record);
  });

  test('a request nobody claimed cannot be handed over', async () => {
    const record = await create(sellRequestRecord());
    await expect(actions.reassign(manager, record.id, { version: 1, assigneeId: 'inspector-2' })).rejects.toMatchObject(conflict);
  });
});

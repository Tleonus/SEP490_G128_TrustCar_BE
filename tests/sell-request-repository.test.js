import { describe, expect, jest, test } from '@jest/globals';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { missingIndexes, SELL_REQUEST_INDEXES } from '../src/migrations/sellRequestIndexes.js';
import { fakeSellRequestCollection } from './helpers/fakeSellRequests.js';

const scope = { ownerId: 'customer-1', requestRef: 'ref-1' };
const data = (overrides = {}) => ({
  input: { assessmentId: 'assessment-1' }, status: 'SUBMITTED', receivedAt: '2026-12-27T03:00:00.000Z',
  quotes: [], history: [], assignee: null, ...overrides,
});
const entry = { at: '2026-12-27T04:00:00.000Z', action: 'CLAIM' };

describe('sell request repository', () => {
  test('stores one record per owner and reference, also for simultaneous submissions', async () => {
    const requests = fakeSellRequestCollection();
    const repository = createSellRequestRepository({ requests });
    const [first, second] = await Promise.all([
      repository.createIfAbsent(scope, data()), repository.createIfAbsent(scope, data({ receivedAt: 'later' })),
    ]);
    expect(first).toEqual(second);
    expect(first).toMatchObject({ code: expect.stringMatching(/^SR-[A-Z2-9]{8}$/), version: 1, status: 'SUBMITTED' });
    expect(first).not.toHaveProperty('open');
    expect(await repository.find(scope)).toEqual(first);
    expect(requests.rows()).toHaveLength(1);
  });

  test('a second open request for the same assessment is refused, a closed one does not block', async () => {
    const requests = fakeSellRequestCollection();
    const repository = createSellRequestRepository({ requests });
    const first = await repository.createIfAbsent(scope, data());
    const other = { ...scope, requestRef: 'ref-2' };
    await expect(repository.createIfAbsent(other, data()))
      .rejects.toMatchObject({ code: 'SELL_REQUEST_ALREADY_OPEN', statusCode: 409 });
    await repository.updateIfCurrent(first, { set: { status: 'WITHDRAWN' }, history: entry });
    await expect(repository.createIfAbsent(other, data())).resolves.toMatchObject({ status: 'SUBMITTED' });
  });

  test('retries with a new code when the generated one is taken, and gives up after three', async () => {
    const requests = fakeSellRequestCollection();
    const codes = ['SR-A', 'SR-A', 'SR-B'];
    const repository = createSellRequestRepository({ requests, makeCode: () => codes.shift() ?? 'SR-A' });
    await repository.createIfAbsent(scope, data());
    const second = await repository.createIfAbsent({ ...scope, requestRef: 'ref-2' }, data({ input: { assessmentId: 'a2' } }));
    expect(second.code).toBe('SR-B');
    await expect(repository.createIfAbsent({ ...scope, requestRef: 'ref-3' }, data({ input: { assessmentId: 'a3' } })))
      .rejects.toMatchObject({ code: 11000 });
  });

  test('a guarded update writes state, quote and history together and only once per version', async () => {
    const requests = fakeSellRequestCollection();
    const repository = createSellRequestRepository({ requests });
    const record = await repository.createIfAbsent(scope, data());
    const change = { set: { status: 'QUOTED' }, quote: { version: 1 }, history: entry };
    const results = await Promise.all([
      repository.updateIfCurrent(record, change), repository.updateIfCurrent(record, change),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await repository.findById(record.id)).toMatchObject({
      status: 'QUOTED', version: 2, quotes: [{ version: 1 }], history: [entry], updatedAt: entry.at,
    });
    await expect(repository.updateIfCurrent(record, { set: {} })).rejects.toThrow(TypeError);
  });

  test('reads are scoped, sorted newest first and paged', async () => {
    const requests = fakeSellRequestCollection();
    const repository = createSellRequestRepository({ requests });
    for (let index = 1; index <= 3; index += 1) {
      await repository.createIfAbsent({ ownerId: index === 3 ? 'customer-2' : 'customer-1', requestRef: `r${index}` }, data({
        input: { assessmentId: `a${index}` }, receivedAt: `2026-12-2${index}T00:00:00.000Z`,
        assignee: index === 1 ? { id: 'staff-1' } : null,
      }));
    }
    const all = await repository.listForStaff({}, { page: 1, limit: 2 });
    expect(all.total).toBe(3);
    expect(all.items.map(item => item.input.assessmentId)).toEqual(['a3', 'a2']);
    expect((await repository.listForStaff({}, { page: 2, limit: 2 })).items.map(item => item.input.assessmentId)).toEqual(['a1']);
    expect((await repository.listForStaff({ assigneeId: 'staff-1' }, { page: 1, limit: 20 })).total).toBe(1);
    expect((await repository.listForStaff({ status: 'QUOTED' }, { page: 1, limit: 20 })).total).toBe(0);
    expect((await repository.listByOwner('customer-1', { page: 1, limit: 20 })).total).toBe(2);
    expect(await repository.countSince('customer-1', '2026-12-22T00:00:00.000Z')).toBe(1);
    expect(await repository.findByOwner(all.items[0].id, 'customer-1')).toBeNull();
    expect(await repository.findByOwner(all.items[0].id, 'customer-2')).toMatchObject({ ownerId: 'customer-2' });
  });

  test('is unavailable until both unique indexes exist with the right shape', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const requests = fakeSellRequestCollection();
    const repository = createSellRequestRepository({ requests });
    const existing = SELL_REQUEST_INDEXES.map(({ key, options }) => ({ key, ...options }));
    const unavailable = { code: 'SELL_REQUEST_UNAVAILABLE', statusCode: 503 };

    requests.indexes = async () => { throw new Error('ns does not exist'); };
    await expect(repository.assertReady()).rejects.toMatchObject(unavailable);
    requests.indexes = async () => existing.map(index => ({ ...index, unique: undefined }));
    await expect(repository.assertReady()).rejects.toMatchObject(unavailable);
    requests.indexes = async () => existing.filter(index => index.unique);
    await expect(repository.assertReady()).resolves.toBeUndefined();
    requests.indexes = async () => { throw new Error('checked again'); };
    await expect(repository.assertReady()).resolves.toBeUndefined();
    expect(missingIndexes(existing)).toEqual([]);
    log.mockRestore();
  });
});

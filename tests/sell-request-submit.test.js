import { describe, expect, jest, test } from '@jest/globals';
import { createSubmitSellRequest } from '../src/helpers/customer_cpo/usecases/submitSellRequest.js';
import { createValuationPersistence } from '../src/repositories/customer_cpo/valuationPersistence.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { fakeSellRequestCollection, requiredPhotoAnswers, requiredPhotos as evidence } from './helpers/fakeSellRequests.js';

const actor = { id: 'user-1', customerId: 'customer-1' };
const start = Date.parse('2026-12-27T03:00:00.000Z');

function fixture({ valuation = null, describeForm } = {}) {
  let now = start;
  const requests = fakeSellRequestCollection();
  const sellRequests = createSellRequestRepository({ requests });
  const drafts = { findByOwner: async (id, ownerId) => ({
    id, ownerId, status: 'SUBMITTED', templateKey: 'GASOLINE', revision: 1, submittedAt: '2026-12-26T03:00:00.000Z', evidence,
    submission: { answers: { make: 'Mazda', ...requiredPhotoAnswers }, evidenceIds: evidence.map(({ id: photo }) => photo), assessment: { status: 'NEEDS_INFORMATION' } },
  }) };
  const submit = createSubmitSellRequest({
    drafts, sellRequests, valuations: { findLatestEstimated: async () => valuation },
    templates: { describe: describeForm ?? (async () => ({ fields: [], criteria: [{ id: 'ENGINE', label: 'Động cơ' }] })) },
    now: () => now,
  });
  const send = (number, assessmentId = `assessment-${number}`) => submit(actor, {
    assessmentId, requestRef: `ref-${number}`, contactPhone: '0900000001', desiredPriceVnd: 500000000,
  });
  return { send, requests, sellRequests, setNow: value => { now = value; } };
}

describe('sell request submission rules', () => {
  test('one open request per assessment: same reference replays, another reference is refused', async () => {
    const { send, requests } = fixture();
    const first = await send(1);
    expect(first).toEqual({ id: expect.any(String), code: expect.any(String), status: 'SUBMITTED', receivedAt: new Date(start).toISOString() });
    expect(await send(1)).toEqual(first);
    await expect(send(2, 'assessment-1')).rejects.toMatchObject({ code: 'SELL_REQUEST_ALREADY_OPEN', statusCode: 409 });
    expect(requests.rows()).toHaveLength(1);
    expect(requests.rows()[0].assessmentSnapshot).toMatchObject({ evidence, criteria: [{ id: 'ENGINE', label: 'Động cơ' }] });
  });

  test('refuses the 11th request within 24 hours, still replays an old one, then accepts again', async () => {
    const { send, setNow, requests } = fixture();
    for (let number = 1; number <= 10; number += 1) await send(number);
    await expect(send(11)).rejects.toMatchObject({ code: 'SELL_REQUEST_LIMIT', statusCode: 429 });
    await expect(send(10)).resolves.toMatchObject({ status: 'SUBMITTED' });
    expect(requests.rows()).toHaveLength(10);
    setNow(start + 86400001);
    await expect(send(11)).resolves.toMatchObject({ status: 'SUBMITTED' });
  });

  test('stores the price suggestion with its type, or none, and never returns it to the customer', async () => {
    const pricing = {
      status: 'ESTIMATED', asOf: start - 1, method: 'COMPARABLE_VEHICLES', policyVersion: 'p1', range: { minVnd: 1, maxVnd: 2 },
    };
    const priced = fixture({ valuation: {
      id: 'attempt', ownerId: actor.customerId, assessmentId: 'assessment-1',
      snapshot: { priceType: 'PURCHASE_REFERENCE' }, result: { pricing },
    } });
    expect(JSON.stringify(await priced.send(1))).not.toMatch(/Vnd|range|policy/);
    expect(priced.requests.rows()[0].valuationSnapshot).toMatchObject({ range: pricing.range, priceType: 'PURCHASE_REFERENCE' });
    const plain = fixture();
    await plain.send(1);
    expect(plain.requests.rows()[0].valuationSnapshot).toBeNull();
  });

  test('accepts the request when the form labels cannot be read', async () => {
    const { send, requests } = fixture({ describeForm: async () => { throw new Error('policy missing'); } });
    await expect(send(1)).resolves.toMatchObject({ status: 'SUBMITTED' });
    expect(requests.rows()[0].assessmentSnapshot).toMatchObject({ fields: [], criteria: [] });
  });

  test('a storage failure is reported without its cause', async () => {
    const { send, requests } = fixture();
    requests.countDocuments = async () => { throw new Error('host db-internal'); };
    const error = await send(1).catch(reason => reason);
    expect(error).toMatchObject({ code: 'SELL_REQUEST_UNAVAILABLE', statusCode: 503 });
    expect(error.message).not.toContain('db-internal');
  });

  test('reads the newest estimate not later than the submission', async () => {
    const valuationAttempts = { findOne: jest.fn(async () => ({ _id: 'x', id: 'attempt-1' })) };
    const { attempts } = createValuationPersistence({ assessments: {}, valuationAttempts });
    await expect(attempts.findLatestEstimated({ assessmentId: 'a', ownerId: 'o', asOf: 5 })).resolves.toEqual({ id: 'attempt-1' });
    expect(valuationAttempts.findOne).toHaveBeenCalledWith({
      assessmentId: 'a', ownerId: 'o', 'result.pricing.status': 'ESTIMATED', 'result.pricing.asOf': { $lte: 5 },
    }, expect.objectContaining({ sort: { 'result.pricing.asOf': -1, _id: -1 } }));
    await expect(attempts.findLatestEstimated({ assessmentId: 'a', ownerId: 'o' })).rejects.toThrow(TypeError);
  });
});

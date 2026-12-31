import { describe, expect, jest, test } from '@jest/globals';
import { createSubmitSellRequest } from '../src/helpers/customer_cpo/usecases/submitSellRequest.js';
import { requiredPhotoAnswers, requiredPhotos } from './helpers/fakeSellRequests.js';

const actor = { id: 'user-1', customerId: 'customer-1' };
const command = {
  assessmentId: 'assessment-1', requestRef: 'ref-1', contactPhone: '+84 900 000 001', desiredPriceVnd: 500000000,
};
const scope = { ownerId: actor.customerId, requestRef: command.requestRef };
const asOf = Date.parse('2026-11-30T06:10:00+07:00');
const receivedAt = new Date(asOf).toISOString();
const assessment = {
  id: command.assessmentId, ownerId: actor.customerId, status: 'SUBMITTED', templateKey: 'GASOLINE', revision: 2,
  submittedAt: '2026-11-29T03:00:00.000Z',
  evidence: requiredPhotos,
  submission: {
    answers: { mileage: 70000, ...requiredPhotoAnswers }, evidenceIds: requiredPhotos.map(({ id }) => id),
    policyVersion: 'policy-1', assessment: { status: 'INELIGIBLE', reasons: ['CRITERION_NOT_MET'] }, missingFieldIds: [],
  },
};
const attempt = {
  id: 'attempt-1', ownerId: actor.customerId, assessmentId: command.assessmentId,
  result: { pricing: {
    status: 'ESTIMATED', asOf: asOf - 1000, method: 'COMPARABLE_VEHICLES', policyVersion: 'price-policy-2',
    range: { minVnd: 430000000, maxVnd: 470000000 },
    sources: [{ id: 'internal-price-record', priceVnd: 460000000 }],
  } },
};
const defaultReceipt = { id: 'sell-1', code: 'SR-1', status: 'SUBMITTED', receivedAt };
const form = { fields: [{ id: 'mileage', label: 'Số km đã đi' }], criteria: [{ id: 'ENGINE', label: 'Động cơ' }] };

function fixture({ record = structuredClone(assessment), valuation = null } = {}) {
  const records = new Map();
  const key = ({ ownerId, requestRef }) => JSON.stringify([ownerId, requestRef]);
  const drafts = { findByOwner: jest.fn(async () => record) };
  const valuations = { findLatestEstimated: jest.fn(async () => valuation) };
  const sellRequests = {
    find: jest.fn(async scope => structuredClone(records.get(key(scope)) ?? null)),
    createIfAbsent: jest.fn(async (scope, data) => {
      const ref = key(scope);
      if (!records.has(ref)) records.set(ref, structuredClone({ ...scope, ...data, id: `sell-${records.size + 1}`, code: `SR-${records.size + 1}` }));
      return structuredClone(records.get(ref));
    }),
    countSince: jest.fn(async () => 0),
    findOpenByAssessments: jest.fn(async () => []),
  };
  return {
    submit: createSubmitSellRequest({
      drafts, valuations, sellRequests, templates: { describe: async () => form }, now: () => asOf,
    }),
    record, records, drafts, valuations, sellRequests,
  };
}

describe('Customer CPO sell request submission', () => {
  test('accepts a submitted assessment that did not pass, without a valuation', async () => {
    const { submit, sellRequests, record } = fixture();
    await expect(submit(actor, command)).resolves.toEqual(defaultReceipt);
    expect(sellRequests.createIfAbsent).toHaveBeenCalledWith(scope, {
      input: { assessmentId: command.assessmentId, contactPhone: '0900000001', desiredPriceVnd: 500000000 },
      assessmentSnapshot: {
        templateKey: assessment.templateKey, revision: assessment.revision, submittedAt: assessment.submittedAt,
        submission: assessment.submission, evidence: requiredPhotos, ...form,
      },
      valuationSnapshot: null,
      reviewDueAt: null, reappraisals: [],
      receivedBy: actor.id,
      receivedAt,
      updatedAt: receivedAt,
      status: 'SUBMITTED', assignee: null, draft: null, quotes: [], visit: null, closedReason: null,
      history: [expect.objectContaining({ at: receivedAt, action: 'SUBMIT', actorId: actor.id, to: 'SUBMITTED' })],
    });
    expect(record).toEqual(assessment);
  });

  test('refuses an assessment submitted without the required photos, but still replays an earlier request', async () => {
    const { submit, record, sellRequests, records } = fixture();
    const receipt = await submit(actor, command);
    delete record.submission.answers.photo_front;
    record.submission.answers.photo_rear = requiredPhotoAnswers.photo_left;
    await expect(submit(actor, command)).resolves.toEqual(receipt);
    await expect(submit(actor, { ...command, requestRef: 'ref-2' })).rejects.toMatchObject({
      code: 'ASSESSMENT_PHOTOS_REQUIRED', statusCode: 422, errors: [{ field: 'photo_front' }, { field: 'photo_rear' }],
    });
    expect(sellRequests.createIfAbsent).toHaveBeenCalledTimes(1);
    expect(records.size).toBe(1);
  });

  test('keeps only the photos that were part of the submission', async () => {
    const extra = { id: 'unused', fieldId: 'photo_tires', phase: 'assessment' };
    const { submit, sellRequests } = fixture({ record: { ...structuredClone(assessment), evidence: [...requiredPhotos, extra] } });
    await submit(actor, command);
    expect((await sellRequests.find(scope)).assessmentSnapshot.evidence).toEqual(requiredPhotos);
  });

  test('captures the original assessment and scoped reference price while keeping negotiation price separate', async () => {
    const { submit, valuations, sellRequests, record } = fixture({ valuation: attempt });
    await expect(submit(actor, {
      ...command, evidenceIds: ['other-photo'], valuationSnapshot: { priceVnd: 1 }, ownerId: 'other-owner',
    })).resolves.toEqual(defaultReceipt);
    expect(valuations.findLatestEstimated).toHaveBeenCalledWith({
      ownerId: actor.customerId, assessmentId: command.assessmentId, asOf,
    });
    record.submission.evidenceIds.push('later-photo');
    const saved = await sellRequests.find(scope);
    expect(saved.input).toEqual({ assessmentId: command.assessmentId, contactPhone: '0900000001', desiredPriceVnd: 500000000 });
    expect(saved.assessmentSnapshot.submission.evidenceIds).toEqual(assessment.submission.evidenceIds);
    expect(saved.valuationSnapshot).toEqual({
      attemptId: 'attempt-1', range: { minVnd: 430000000, maxVnd: 470000000 },
      asOf: asOf - 1000, method: 'COMPARABLE_VEHICLES', policyVersion: 'price-policy-2',
    });
  });

  test.each([
    { ...attempt, ownerId: 'other-owner' },
    { ...attempt, assessmentId: 'other-assessment' },
    { ...attempt, result: null },
    { ...attempt, result: { pricing: { ...attempt.result.pricing, asOf: asOf + 1 } } },
  ])('ignores an unavailable, out-of-scope or future valuation', async valuation => {
    const { submit, sellRequests } = fixture({ valuation });
    await expect(submit(actor, command)).resolves.toEqual(defaultReceipt);
    await expect(sellRequests.find(scope)).resolves.toMatchObject({ valuationSnapshot: null });
  });

  test('accepts a request during a price lookup failure and keeps the same evidence on retry', async () => {
    const { submit, valuations, records, sellRequests } = fixture({ valuation: attempt });
    valuations.findLatestEstimated.mockRejectedValueOnce(new Error('private pricing provider error'));
    await expect(submit(actor, command)).resolves.toEqual(defaultReceipt);
    await expect(submit(actor, command)).resolves.toEqual(defaultReceipt);
    expect(valuations.findLatestEstimated).toHaveBeenCalledTimes(1);
    expect(records.size).toBe(1);
    await expect(sellRequests.find(scope)).resolves.toMatchObject({ valuationSnapshot: null });
  });

  test('treats formatting changes in the same contact number as the same request', async () => {
    const { submit, records, sellRequests, valuations } = fixture();
    await expect(submit(actor, command)).resolves.toEqual(defaultReceipt);
    await expect(submit(actor, { ...command, contactPhone: '0900-000-001' })).resolves.toEqual(defaultReceipt);
    expect(records.size).toBe(1);
    expect(sellRequests.createIfAbsent).toHaveBeenCalledTimes(1);
    expect(valuations.findLatestEstimated).toHaveBeenCalledTimes(1);
  });

  test.each([
    { contactPhone: '0910000002' },
    { desiredPriceVnd: 510000000 },
    { assessmentId: 'assessment-2' },
  ])('returns a conflict if the same reference is used with different customer data', async changes => {
    const { submit, drafts, records, sellRequests } = fixture();
    await submit(actor, command);
    if (changes.assessmentId) drafts.findByOwner.mockResolvedValue({ ...assessment, id: changes.assessmentId });
    await expect(submit(actor, { ...command, ...changes }))
      .rejects.toMatchObject({ code: 'SELL_REQUEST_REFERENCE_CONFLICT', statusCode: 409 });
    expect(records.size).toBe(1);
    expect(sellRequests.createIfAbsent).toHaveBeenCalledTimes(1);
  });

  test('returns the same receipt for concurrent submissions with identical input', async () => {
    const { submit, records, sellRequests } = fixture({ valuation: attempt });
    const results = await Promise.all([submit(actor, command), submit(actor, command)]);
    expect(results).toEqual([defaultReceipt, defaultReceipt]);
    expect(sellRequests.createIfAbsent).toHaveBeenCalledTimes(2);
    expect(records.size).toBe(1);
  });

  test('detects conflicting input from the winning record when both submissions reach the writer', async () => {
    const { submit, records, sellRequests } = fixture();
    const edited = { ...command, desiredPriceVnd: 510000000 };
    const responses = await Promise.allSettled([submit(actor, command), submit(actor, edited)]);
    expect(responses.filter(r => r.status === 'fulfilled')).toEqual([{ status: 'fulfilled', value: defaultReceipt }]);
    expect(responses.filter(r => r.status === 'rejected')).toEqual([{
      status: 'rejected', reason: expect.objectContaining({ code: 'SELL_REQUEST_REFERENCE_CONFLICT', statusCode: 409 }),
    }]);
    expect(sellRequests.createIfAbsent).toHaveBeenCalledTimes(2);
    expect(records.size).toBe(1);
  });

  test('scopes the same reference to separate owners', async () => {
    const { submit, drafts, records } = fixture();
    await expect(submit(actor, command)).resolves.toEqual(defaultReceipt);
    const other = { id: 'user-2', customerId: 'customer-2' };
    const otherCommand = { ...command, assessmentId: 'assessment-2' };
    drafts.findByOwner.mockResolvedValue({ ...assessment, id: otherCommand.assessmentId, ownerId: other.customerId });
    await expect(submit(other, otherCommand)).resolves.toEqual({ ...defaultReceipt, id: 'sell-2', code: 'SR-2' });
    expect(records.size).toBe(2);
  });

  test.each([
    [null, 'UNAUTHENTICATED', 401],
    [{ id: actor.id }, 'FORBIDDEN', 403],
    [{ id: 'another-user', customerId: 'another-owner' }, 'ASSESSMENT_NOT_FOUND', 404],
  ])('rejects requests outside the customer or assessment scope', async (caller, code, statusCode) => {
    const { submit, sellRequests, valuations } = fixture();
    await expect(submit(caller, command)).rejects.toMatchObject({ code, statusCode });
    expect(sellRequests.find).not.toHaveBeenCalled();
    expect(valuations.findLatestEstimated).not.toHaveBeenCalled();
    expect(sellRequests.createIfAbsent).not.toHaveBeenCalled();
  });

  test('requires submission of the assessment without applying a preliminary result gate', async () => {
    const { submit, sellRequests } = fixture({ record: { ...assessment, status: 'DRAFT' } });
    await expect(submit(actor, command)).rejects.toMatchObject({ code: 'ASSESSMENT_NOT_SUBMITTED', statusCode: 409 });
    expect(sellRequests.find).not.toHaveBeenCalled();
  });

  test.each([
    { assessmentId: null }, { requestRef: ' ' }, { contactPhone: 'contact@example.com' },
    { desiredPriceVnd: 0 }, { desiredPriceVnd: null }, { desiredPriceVnd: 9999999 }, { desiredPriceVnd: '500000000' },
  ])('rejects invalid input without passing it to a port', async changes => {
    const { submit, drafts, sellRequests } = fixture();
    await expect(submit(actor, { ...command, ...changes })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 422 });
    expect(drafts.findByOwner).not.toHaveBeenCalled();
    expect(sellRequests.createIfAbsent).not.toHaveBeenCalled();
  });

  test('does not return receipts from outside the requested owner or reference', async () => {
    const { submit, sellRequests, valuations } = fixture();
    sellRequests.find.mockResolvedValue({ ...defaultReceipt, ...scope, ownerId: 'other-owner' });
    await expect(submit(actor, command)).rejects.toMatchObject({ code: 'SELL_REQUEST_UNAVAILABLE', statusCode: 503 });
    expect(valuations.findLatestEstimated).not.toHaveBeenCalled();
    sellRequests.find.mockResolvedValue(null);
    sellRequests.createIfAbsent.mockResolvedValue({ ...defaultReceipt, ...scope, requestRef: 'wrong-ref' });
    await expect(submit(actor, command)).rejects.toMatchObject({ code: 'SELL_REQUEST_UNAVAILABLE', statusCode: 503 });
  });

  test('recovers the saved receipt after loss of the write acknowledgement without disclosing the error', async () => {
    const { submit, records, sellRequests } = fixture();
    const create = sellRequests.createIfAbsent.getMockImplementation();
    sellRequests.createIfAbsent.mockImplementationOnce(async (...args) => {
      await create(...args);
      throw new Error('private write error');
    });
    await expect(submit(actor, command)).rejects.toMatchObject({
      code: 'SELL_REQUEST_UNAVAILABLE', statusCode: 503, message: 'Chưa thể tiếp nhận yêu cầu bán. Vui lòng thử lại.',
    });
    await expect(submit(actor, command)).resolves.toEqual(defaultReceipt);
    expect(sellRequests.createIfAbsent).toHaveBeenCalledTimes(1);
    expect(records.size).toBe(1);
  });
});

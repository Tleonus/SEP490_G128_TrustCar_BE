import { describe, expect, jest, test } from '@jest/globals';
import { PreliminaryAssessmentResult } from '../src/helpers/customer_cpo/domain/assessmentScore.js';
import { ValuationPriceKind } from '../src/helpers/customer_cpo/domain/valuationPricing.js';
import { QuestionType } from '../src/helpers/inspections/domain/formDefinition.js';
import { createCheckValuationEligibility } from '../src/helpers/customer_cpo/usecases/checkValuationEligibility.js';
import { createEstimateSalePrice } from '../src/helpers/customer_cpo/usecases/estimateSalePrice.js';

const { SHOWROOM_LISTING, COMPLETED_SALE, MARKET_ASKING, NEW_CAR_REFERENCE } = ValuationPriceKind;
const actor = { id: 'user-1', customerId: 'customer-1' };
const command = { assessmentId: 'assessment-1', attemptId: 'attempt-1', answers: { mileage: 45000 } };
const now = 1800000000000;
const rawProviderMessage = 'private provider error and caller data';
const scope = { ownerId: actor.customerId, assessmentId: command.assessmentId, attemptId: command.attemptId };
const assessment = {
  id: command.assessmentId,
  ownerId: actor.customerId,
  status: 'SUBMITTED',
  templateKey: 'GASOLINE',
  revision: 3,
  officialCertification: 'UNCHANGED',
  submission: {
    assessment: { status: PreliminaryAssessmentResult.ELIGIBLE },
    answers: { photos: ['private-photo-1'] },
    evidenceIds: ['private-photo-1'],
  },
};

const sample = (source, kind, priceVnd) => ({
  id: `private-${source}`, source, kind, priceVnd, observedAt: now - 500, priceBasis: 'FULL_PRICE', model: 'sedan',
});
const pricesByKind = [
  sample('showroom', SHOWROOM_LISTING, 500000000),
  sample('sales', COMPLETED_SALE, 485000000),
  sample('market', MARKET_ASKING, 510000000),
  sample('manufacturer', NEW_CAR_REFERENCE, 650000000),
];
const pricingPolicy = {
  version: 'pricing-v1',
  sources: pricesByKind.map(({ source: id, kind }) => ({ id, kind, maxAgeMs: 1000 })),
  minimumSamples: 2,
  matchesVehicle: (vehicle, comparable) => vehicle.model === comparable.model,
  matchesNewCarReference: (vehicle, reference) => vehicle.model === reference.model,
  estimateRange: (_vehicle, comparables) => ({
    minVnd: Math.min(...comparables.map(price => price.priceVnd)),
    maxVnd: Math.max(...comparables.map(price => price.priceVnd)),
  }),
};

function fakeAttemptStore() {
  const records = new Map();
  const key = ({ ownerId, assessmentId, attemptId }) => JSON.stringify([ownerId, assessmentId, attemptId]);
  return {
    find: jest.fn(async scope => structuredClone(records.get(key(scope)) ?? null)),
    startIfAbsent: jest.fn(async (scope, snapshot) => {
      const recordKey = key(scope);
      if (!records.has(recordKey)) {
        const { ownerId, assessmentId, attemptId } = scope;
        records.set(recordKey, { id: attemptId, assessmentId, ownerId, snapshot: structuredClone(snapshot), result: null });
      }
      return structuredClone(records.get(recordKey));
    }),
    saveResultIfAbsent: jest.fn(async (scope, result) => {
      const record = records.get(key(scope));
      record.result ??= structuredClone(result);
      return structuredClone(record);
    }),
  };
}

function fixture({
  record = structuredClone(assessment),
  allowedAssessmentStatuses = [PreliminaryAssessmentResult.ELIGIBLE],
  analysis = { explain: jest.fn(async () => ({ factors: [COMPLETED_SALE, MARKET_ASKING] })) },
} = {}) {
  const eligibilityPolicy = {
    templateKey: assessment.templateKey,
    revision: assessment.revision,
    allowedAssessmentStatuses,
    fields: [
      { id: 'mileage', type: QuestionType.NUMBER, required: true, config: { min: 0, integer: true } },
      { id: 'photos', type: QuestionType.IMAGE, required: true, config: { minCount: 1, maxCount: 2 }, reuseFrom: 'photos' },
    ],
  };
  const drafts = { findByOwner: jest.fn(async () => record) };
  const policies = { findApprovedForRevision: jest.fn(async () => eligibilityPolicy) };
  const evidence = { belongsToDraft: jest.fn(async ({ evidenceId }) => evidenceId === 'private-photo-1') };
  const checkValuationEligibility = createCheckValuationEligibility({ drafts, policies, evidence });
  const prepareInputs = jest.fn(async ({ answers }) => ({
    vehicle: { model: 'sedan', mileage: answers.mileage }, policyVersion: pricingPolicy.version,
  }));
  const prices = { load: jest.fn(async () => ({ policy: pricingPolicy, samples: pricesByKind.slice(0, 3) })) };
  const attempts = fakeAttemptStore();
  const estimate = createEstimateSalePrice({
    drafts, checkValuationEligibility, prepareInputs, prices, analysis, attempts, now: () => now,
  });
  return { estimate, record, drafts, policies, evidence, prepareInputs, prices, analysis, attempts };
}

describe('Customer CPO sale price estimation', () => {
  test('uses verified inputs, approved price samples and a bounded AI explanation', async () => {
    const { estimate, record, prepareInputs, attempts, analysis } = fixture();
    const result = await estimate(actor, command);

    expect(prepareInputs).toHaveBeenCalledWith({
      assessmentId: command.assessmentId, ownerId: actor.customerId,
      answers: { mileage: 45000, photos: ['private-photo-1'] },
    });
    expect(analysis.explain).toHaveBeenCalledWith({
      method: 'COMPARABLE_VEHICLES', range: { minVnd: 485000000, maxVnd: 510000000 },
      evidenceCounts: { [SHOWROOM_LISTING]: 1, [COMPLETED_SALE]: 1, [MARKET_ASKING]: 1 },
    });
    expect(result).toEqual({
      status: 'ESTIMATED',
      label: 'Giá bán tham khảo',
      notice: 'Showroom sẽ xác nhận giá chào mua sau khi xem xe.',
      range: { minVnd: 485000000, maxVnd: 510000000 }, method: 'COMPARABLE_VEHICLES',
      asOf: now, policyVersion: pricingPolicy.version,
      sources: pricesByKind.slice(0, 3).map(({ source, kind, observedAt }) => ({ source, kind, observedAt })),
      explanation: [
        'Tham chiếu giá giao dịch đã chốt của xe tương đương.',
        'Tham chiếu giá rao của xe tương đương trên thị trường.',
      ],
    });
    expect(attempts.saveResultIfAbsent).toHaveBeenCalledWith(scope, {
      pricing: expect.objectContaining({
        sources: expect.arrayContaining([expect.objectContaining({ id: 'private-sales', priceVnd: 485000000 })]),
        asOf: now, policyVersion: pricingPolicy.version,
      }),
      factors: [COMPLETED_SALE, MARKET_ASKING],
    });
    expect(record).toEqual(assessment);
  });

  test.each([
    ['ASSESSMENT_NOT_SUBMITTED', 'DRAFT', [PreliminaryAssessmentResult.ELIGIBLE], command.answers],
    ['ASSESSMENT_STATUS_NOT_ALLOWED', 'SUBMITTED', [], command.answers],
    ['VALUATION_INPUT_REQUIRED', 'SUBMITTED', [PreliminaryAssessmentResult.ELIGIBLE], {}],
  ])('blocks estimation with %s', async (reason, status, allowed, answers) => {
    const { estimate, attempts, prices, analysis } = fixture({
      record: { ...assessment, status }, allowedAssessmentStatuses: allowed,
    });
    const result = await estimate(actor, { ...command, answers });
    expect(result).toMatchObject({ status: 'BLOCKED', reason });
    if (reason === 'VALUATION_INPUT_REQUIRED') expect(result.missingFieldIds).toEqual(['mileage']);
    expect(attempts.startIfAbsent).not.toHaveBeenCalled();
    expect(prices.load).not.toHaveBeenCalled();
    expect(analysis.explain).not.toHaveBeenCalled();
  });

  test('blocks when pricing policy cannot be selected', async () => {
    const { estimate, prepareInputs, attempts, analysis } = fixture();
    prepareInputs.mockResolvedValue(null);
    await expect(estimate(actor, command)).resolves.toEqual({ status: 'BLOCKED', reason: 'VALUATION_POLICY_UNAVAILABLE' });
    expect(attempts.startIfAbsent).not.toHaveBeenCalled();
    expect(analysis.explain).not.toHaveBeenCalled();
  });

  test.each([
    [null, 'UNAUTHENTICATED', 401],
    [{ id: actor.id }, 'FORBIDDEN', 403],
    [{ id: 'other-user', customerId: 'other-owner' }, 'ASSESSMENT_NOT_FOUND', 404],
  ])('denies unauthorized access before reading attempts or prices', async (caller, code, statusCode) => {
    const { estimate, attempts, prices } = fixture();
    await expect(estimate(caller, command)).rejects.toMatchObject({ code, statusCode });
    expect(attempts.find).not.toHaveBeenCalled();
    expect(prices.load).not.toHaveBeenCalled();
  });

  test('rejects an invalid attempt id and an unowned photo', async () => {
    const { estimate, attempts } = fixture();
    await expect(estimate(actor, { ...command, attemptId: ' ' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(estimate(actor, { ...command, answers: { mileage: 45000, photos: ['other-photo'] } }))
      .rejects.toMatchObject({ code: 'ASSESSMENT_EVIDENCE_NOT_FOUND' });
    expect(attempts.startIfAbsent).not.toHaveBeenCalled();
  });

  test('rechecks ownership before returning a saved result and denies an attempt from the wrong scope', async () => {
    const { estimate, drafts, attempts, prices } = fixture();
    await estimate(actor, command);
    drafts.findByOwner.mockResolvedValueOnce({ ...assessment, ownerId: 'other-owner' });
    await expect(estimate(actor, command)).rejects.toMatchObject({ code: 'ASSESSMENT_NOT_FOUND' });
    expect(attempts.find).toHaveBeenCalledTimes(1);
    attempts.find.mockResolvedValueOnce({ id: command.attemptId, assessmentId: 'other-assessment', ownerId: actor.customerId });
    await expect(estimate(actor, command)).rejects.toMatchObject({ code: 'ASSESSMENT_NOT_FOUND' });
    expect(prices.load).toHaveBeenCalledTimes(1);
  });

  test('retains the checked snapshot and pinned policy on retry, then replays the saved result', async () => {
    const { estimate, prepareInputs, prices, analysis, attempts } = fixture();
    prices.load.mockRejectedValueOnce(new Error(rawProviderMessage));
    await expect(estimate(actor, command)).resolves.toEqual({ status: 'UNAVAILABLE', reason: 'VALUATION_PRICING_UNAVAILABLE' });
    expect(attempts.saveResultIfAbsent).not.toHaveBeenCalled();
    const original = await attempts.find(scope);
    expect(original.snapshot).toEqual({
      answers: { mileage: 45000, photos: ['private-photo-1'] },
      vehicle: { model: 'sedan', mileage: 45000 }, policyVersion: 'pricing-v1',
    });

    const changedCommand = { ...command, answers: { mileage: 90000, photos: ['other-photo'] } };
    const result = await estimate(actor, changedCommand);
    expect(result.status).toBe('ESTIMATED');
    expect(prices.load).toHaveBeenLastCalledWith({ vehicle: original.snapshot.vehicle, policyVersion: 'pricing-v1', asOf: now });
    expect(prepareInputs).toHaveBeenCalledTimes(1);
    expect(attempts.startIfAbsent).toHaveBeenCalledTimes(1);
    await expect(estimate(actor, changedCommand)).resolves.toEqual(result);
    expect(prices.load).toHaveBeenCalledTimes(2);
    expect(analysis.explain).toHaveBeenCalledTimes(1);
    expect(attempts.saveResultIfAbsent).toHaveBeenCalledTimes(1);
  });

  test('does not substitute a different pricing policy for an existing snapshot', async () => {
    const { estimate, prices, attempts } = fixture();
    prices.load.mockResolvedValueOnce({ policy: { ...pricingPolicy, version: 'pricing-v2' } });
    await expect(estimate(actor, command)).resolves.toEqual({ status: 'UNAVAILABLE', reason: 'VALUATION_POLICY_UNAVAILABLE' });
    expect(attempts.saveResultIfAbsent).not.toHaveBeenCalled();
  });

  test('returns the same winning snapshot and result in concurrent calls with different inputs', async () => {
    const { estimate, analysis, attempts, prices } = fixture();
    analysis.explain.mockResolvedValueOnce({ factors: [SHOWROOM_LISTING] });
    const [first, second] = await Promise.all([
      estimate(actor, command),
      estimate(actor, { ...command, answers: { mileage: 60000 } }),
    ]);
    const saved = await attempts.find(scope);
    expect(attempts.startIfAbsent).toHaveBeenCalledTimes(2);
    expect(prices.load.mock.calls.map(([query]) => query.vehicle.mileage)).toEqual([
      saved.snapshot.answers.mileage, saved.snapshot.answers.mileage,
    ]);
    expect(attempts.saveResultIfAbsent).toHaveBeenCalledTimes(2);
    expect(saved.result.factors).toEqual([SHOWROOM_LISTING]);
    expect(first.status).toBe('ESTIMATED');
    expect(second).toEqual(first);
  });

  test('uses sourced new-car depreciation when comparable samples are insufficient', async () => {
    const { estimate, prices, analysis } = fixture();
    prices.load.mockResolvedValue({
      policy: pricingPolicy, samples: [pricesByKind[2]], newCarReference: pricesByKind[3],
      depreciationRule: { id: 'new-car-rule', version: '1', cumulativeRate: 0.2 },
    });
    analysis.explain.mockResolvedValue({ factors: [NEW_CAR_REFERENCE] });
    await expect(estimate(actor, command)).resolves.toMatchObject({
      status: 'ESTIMATED', method: 'CUMULATIVE_DEPRECIATION', range: { minVnd: 520000000, maxVnd: 520000000 },
      sources: [{ source: 'manufacturer', kind: NEW_CAR_REFERENCE, observedAt: now - 500 }],
    });
    expect(analysis.explain).toHaveBeenCalledWith({
      method: 'CUMULATIVE_DEPRECIATION', range: { minVnd: 520000000, maxVnd: 520000000 },
      cumulativeRate: 0.2, evidenceCounts: { [NEW_CAR_REFERENCE]: 1 },
    });
  });

  test('reports insufficient data without calling AI or discarding the validated attempt', async () => {
    const { estimate, prices, attempts, analysis } = fixture();
    prices.load.mockResolvedValue({ policy: pricingPolicy, samples: [] });
    await expect(estimate(actor, command)).resolves.toEqual({ status: 'UNAVAILABLE', reason: 'INSUFFICIENT_PRICING_DATA' });
    expect(analysis.explain).not.toHaveBeenCalled();
    expect(attempts.saveResultIfAbsent).not.toHaveBeenCalled();
    await expect(attempts.find(scope)).resolves.toMatchObject({ snapshot: { answers: { mileage: 45000 } }, result: null });
  });

  test.each([
    { factors: [NEW_CAR_REFERENCE] },
    { factors: [MARKET_ASKING, MARKET_ASKING] },
    { factors: [], text: rawProviderMessage },
    { factors: [COMPLETED_SALE], range: { minVnd: 1, maxVnd: 3 } },
  ])('discards invalid AI output and explains the calculated price from its sources', async response => {
    const { estimate, analysis, attempts } = fixture();
    analysis.explain.mockResolvedValue(response);
    const result = await estimate(actor, command);
    expect(result).toMatchObject({
      status: 'ESTIMATED', analysisMode: 'SOURCE_BASED', range: { minVnd: 485000000, maxVnd: 510000000 },
    });
    expect(JSON.stringify(result)).not.toContain(rawProviderMessage);
    expect(attempts.saveResultIfAbsent).toHaveBeenCalledWith(scope, expect.objectContaining({
      analysisMode: 'SOURCE_BASED', factors: [SHOWROOM_LISTING, COMPLETED_SALE, MARKET_ASKING],
    }));
  });

  test('reports analysis unavailable when no AI provider is configured', async () => {
    const { estimate, attempts } = fixture({ analysis: null });
    await expect(estimate(actor, command)).resolves.toEqual({ status: 'UNAVAILABLE', reason: 'VALUATION_ANALYSIS_UNAVAILABLE' });
    expect(attempts.saveResultIfAbsent).not.toHaveBeenCalled();
  });

  test('replays the source-based estimate saved after an AI timeout', async () => {
    const { estimate, analysis, attempts } = fixture();
    analysis.explain.mockRejectedValueOnce(new DOMException('fixture timeout', 'TimeoutError'));
    const result = await estimate(actor, command);
    expect(result).toMatchObject({ status: 'ESTIMATED', analysisMode: 'SOURCE_BASED' });
    await expect(estimate(actor, command)).resolves.toEqual(result);
    expect(analysis.explain).toHaveBeenCalledTimes(1);
    expect(attempts.saveResultIfAbsent).toHaveBeenCalledTimes(1);
  });

  test('allows retry after a store write failure with a safe public reason', async () => {
    const { estimate, analysis, attempts } = fixture();
    analysis.explain.mockRejectedValueOnce(new DOMException('fixture timeout', 'TimeoutError'));
    attempts.saveResultIfAbsent.mockRejectedValueOnce(new Error(rawProviderMessage));
    await expect(estimate(actor, command)).resolves.toEqual({ status: 'UNAVAILABLE', reason: 'VALUATION_UNAVAILABLE' });
    const result = await estimate(actor, command);
    expect(result.status).toBe('ESTIMATED');
    expect(result).not.toHaveProperty('analysisMode');
    expect(attempts.startIfAbsent).toHaveBeenCalledTimes(1);
  });
});

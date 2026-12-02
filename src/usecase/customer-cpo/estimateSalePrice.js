import { estimateValuationPricing } from '../../domain/customer-cpo/valuationPricing.js';
import { applyConditionPricing, CONDITION_FACTOR } from '../../domain/customer-cpo/conditionPricing.js';
import { calculateCustomerPurchaseRange, CustomerPriceType } from '../../domain/customer-cpo/purchaseQuote.js';
import { publicEstimate, SOURCE_BASED_ANALYSIS } from './valuationResultView.js';

const { SALE_REFERENCE, PURCHASE_REFERENCE } = CustomerPriceType;

const isId = value => typeof value === 'string' && value.length > 0 && value === value.trim();
const unavailable = reason => ({ status: 'UNAVAILABLE', reason });
const valuationError = (code, statusCode, message) => Object.assign(new Error(message), { code, statusCode });
const assessmentNotFound = () => valuationError('ASSESSMENT_NOT_FOUND', 404, 'Không tìm thấy hồ sơ tự đánh giá.');
const invalidInput = () => valuationError('VALIDATION_ERROR', 422, 'Dữ liệu định giá không hợp lệ.');

function belongsToAttempt(attempt, scope) {
  return attempt?.id === scope.attemptId && attempt.assessmentId === scope.assessmentId &&
    attempt.ownerId === scope.ownerId;
}

async function checkInputs(check, actor, assessmentId, answers) {
  try {
    return await check(actor, { assessmentId, answers });
  } catch (error) {
    switch (error?.code) {
      case 'ASSESSMENT_NOT_FOUND': throw assessmentNotFound();
      case 'ASSESSMENT_EVIDENCE_NOT_FOUND':
        throw valuationError('ASSESSMENT_EVIDENCE_NOT_FOUND', 404, 'Không tìm thấy bằng chứng phù hợp với hồ sơ.');
      case 'VALIDATION_ERROR': throw invalidInput();
      default: return null;
    }
  }
}

async function analyzePricing(analysis, pricing) {
  const counts = new Map();
  for (const { kind } of pricing.sources) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const evidenceCounts = Object.fromEntries(counts);
  const { method, range, depreciation } = pricing;
  const request = { method, range: { ...range }, evidenceCounts };
  if (depreciation) request.cumulativeRate = depreciation.cumulativeRate;
  if (pricing.condition) {
    const { discountBps, criteria } = pricing.condition;
    request.condition = {
      discountBps,
      criteria: criteria.map(({ criterionId, outcome, verification, discountBps: ruleDiscountBps }) => (
        { criterionId, outcome, verification, discountBps: ruleDiscountBps }
      )),
    };
  }

  try {
    const response = await analysis.explain(request);
    const factors = response?.factors;
    const allowed = new Set(counts.keys());
    if (pricing.condition) allowed.add(CONDITION_FACTOR);
    if (!response || Object.keys(response).length !== 1 || !Array.isArray(factors) ||
        factors.length === 0 || factors.length > allowed.size ||
        new Set(factors).size !== factors.length || !Array.from(factors).every(factor => allowed.has(factor)) ||
        !factors.some(factor => counts.has(factor)) ||
        (pricing.condition && !factors.includes(CONDITION_FACTOR))) {
      return null;
    }
    return [...factors];
  } catch {
    return null;
  }
}

/**
 * prepareInputs resolves the canonical vehicle and approved pricing policy version
 * from an owned assessment and its validated answers.
 * prices.load returns normalized T005 data for the pinned policy version.
 *
 * Attempts are scoped by ownerId, assessmentId and attemptId. find returns null
 * for a miss. startIfAbsent and saveResultIfAbsent must atomically return the
 * winning record { id, assessmentId, ownerId, snapshot, result }, keeping the
 * first snapshot and first successful result for that scope.
 *
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-006
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-007
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-008
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-017
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-020
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-021
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-022
 */
export function createEstimateSalePrice({
  drafts, checkValuationEligibility, prepareInputs, prices, analysis, attempts, now = Date.now, requireCondition = false,
  purchaseQuotePolicy = null,
}) {
  return async function estimateSalePrice(actor, command) {
    if (!isId(actor?.id)) throw valuationError('UNAUTHENTICATED', 401, 'Vui lòng đăng nhập.');
    const ownerId = actor.customerId;
    if (!isId(ownerId)) throw valuationError('FORBIDDEN', 403, 'Bạn không có quyền thực hiện thao tác này.');
    const { assessmentId, attemptId, answers, priceType = SALE_REFERENCE } = command ?? {};
    const isPurchase = priceType === PURCHASE_REFERENCE;
    if (!isId(assessmentId) || !isId(attemptId) || (!isPurchase && priceType !== SALE_REFERENCE)) throw invalidInput();
    const scope = { ownerId, assessmentId, attemptId };

    let record;
    let attempt;
    try {
      record = await drafts.findByOwner(assessmentId, ownerId);
      if (record?.id === assessmentId && record.ownerId === ownerId && record.status === 'SUBMITTED') {
        attempt = await attempts.find(scope);
      }
    } catch {
      return unavailable('VALUATION_UNAVAILABLE');
    }
    if (record?.id !== assessmentId || record.ownerId !== ownerId) throw assessmentNotFound();
    if (record.status !== 'SUBMITTED') return { status: 'BLOCKED', reason: 'ASSESSMENT_NOT_SUBMITTED' };
    if (attempt && !belongsToAttempt(attempt, scope)) throw assessmentNotFound();

    if (!attempt) {
      const eligibility = await checkInputs(checkValuationEligibility, actor, assessmentId, answers);
      if (!eligibility) return unavailable('VALUATION_UNAVAILABLE');
      if (!eligibility.eligible) {
        return { status: 'BLOCKED', reason: eligibility.reason, missingFieldIds: eligibility.missingFieldIds };
      }
      if (isPurchase && !purchaseQuotePolicy) return unavailable('PURCHASE_QUOTE_UNAVAILABLE');

      try {
        const inputs = await prepareInputs({ assessmentId, ownerId, answers: eligibility.answers });
        if (!inputs?.vehicle || !isId(inputs.policyVersion) || (requireCondition && !inputs.condition)) {
          return { status: 'BLOCKED', reason: 'VALUATION_POLICY_UNAVAILABLE' };
        }
        const snapshot = structuredClone({
          answers: eligibility.answers, vehicle: inputs.vehicle, policyVersion: inputs.policyVersion,
          ...(inputs.condition ? { condition: inputs.condition } : {}),
          ...(isPurchase ? { priceType, purchaseQuotePolicyVersion: purchaseQuotePolicy.version } : {}),
        });
        attempt = await attempts.startIfAbsent(scope, snapshot);
      } catch {
        return unavailable('VALUATION_UNAVAILABLE');
      }
      if (!attempt) return unavailable('VALUATION_UNAVAILABLE');
      if (!belongsToAttempt(attempt, scope)) throw assessmentNotFound();
    }
    if ((attempt.snapshot?.priceType ?? SALE_REFERENCE) !== priceType) {
      return { status: 'BLOCKED', reason: 'VALUATION_ATTEMPT_RESTART_REQUIRED' };
    }
    if (attempt.result) return publicEstimate(attempt.result, priceType);
    if (isPurchase) {
      if (!purchaseQuotePolicy) return unavailable('PURCHASE_QUOTE_UNAVAILABLE');
      if (attempt.snapshot.purchaseQuotePolicyVersion !== purchaseQuotePolicy.version) {
        return { status: 'BLOCKED', reason: 'VALUATION_ATTEMPT_RESTART_REQUIRED' };
      }
    }
    const { condition } = attempt.snapshot ?? {};
    if (requireCondition && !condition) {
      return { status: 'BLOCKED', reason: 'VALUATION_CONDITION_RESTART_REQUIRED' };
    }

    let pricing;
    try {
      const { vehicle, policyVersion } = attempt.snapshot;
      const asOf = now();
      const data = await prices.load({ vehicle: structuredClone(vehicle), policyVersion, asOf });
      if (data?.restartRequired) return { status: 'BLOCKED', reason: 'VALUATION_CONDITION_RESTART_REQUIRED' };
      if (data?.policy?.version !== policyVersion) return unavailable('VALUATION_POLICY_UNAVAILABLE');
      pricing = estimateValuationPricing({ ...data, vehicle, asOf });
      if (pricing.status !== 'ESTIMATED' && pricing.reason === 'INSUFFICIENT_PRICING_DATA' &&
          ['UNCONFIGURED', 'UNAVAILABLE'].includes(data.marketStatus)) {
        return unavailable('VALUATION_PRICING_UNAVAILABLE');
      }
    } catch {
      return unavailable('VALUATION_PRICING_UNAVAILABLE');
    }
    if (pricing.status !== 'ESTIMATED') return unavailable(pricing.reason);
    if (condition) {
      pricing = applyConditionPricing(pricing, condition);
      if (!pricing) return unavailable('VALUATION_POLICY_UNAVAILABLE');
    }
    if (isPurchase) {
      const range = calculateCustomerPurchaseRange(pricing, purchaseQuotePolicy);
      if (!range) return unavailable('PURCHASE_QUOTE_UNAVAILABLE');
      pricing = { ...pricing, range };
    }

    if (typeof analysis?.explain !== 'function') return unavailable('VALUATION_ANALYSIS_UNAVAILABLE');

    const aiFactors = await analyzePricing(analysis, pricing);
    const result = { pricing, factors: aiFactors };
    if (!aiFactors) {
      result.factors = [...new Set(pricing.sources.map(({ kind }) => kind))];
      if (pricing.condition) result.factors.push(CONDITION_FACTOR);
      result.analysisMode = SOURCE_BASED_ANALYSIS;
    }

    let saved;
    try {
      saved = await attempts.saveResultIfAbsent(scope, result);
    } catch {
      return unavailable('VALUATION_UNAVAILABLE');
    }
    if (!saved) return unavailable('VALUATION_UNAVAILABLE');
    if (!belongsToAttempt(saved, scope)) throw assessmentNotFound();
    return saved.result ? publicEstimate(saved.result, priceType) : unavailable('VALUATION_UNAVAILABLE');
  };
}

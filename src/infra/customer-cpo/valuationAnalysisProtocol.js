import { ValuationPriceKind } from '../../domain/customer-cpo/valuationPricing.js';
import { AssessmentVerification } from '../../domain/customer-cpo/assessmentScore.js';
import { conditionOutcomes, CONDITION_FACTOR, isDiscountBps, MAX_CONDITION_CRITERIA } from '../../domain/customer-cpo/conditionPricing.js';

const kinds = Object.values(ValuationPriceKind);
const methods = ['COMPARABLE_VEHICLES', 'CUMULATIVE_DEPRECIATION'];
const format = allowed => ({
  type: 'object',
  properties: {
    factors: { type: 'array', items: { type: 'string', enum: allowed }, minItems: 1, maxItems: allowed.length },
  },
  required: ['factors'],
  additionalProperties: false,
});
const isVnd = value => Number.isSafeInteger(value) && value >= 0;
const verificationMethods = new Set(Object.values(AssessmentVerification));

function summarizeCondition({ criteria, discountBps }) {
  if (!isDiscountBps(discountBps) || !Array.isArray(criteria) || criteria.length < 1 ||
      criteria.length > MAX_CONDITION_CRITERIA || !criteria.every(criterion => criterion &&
        typeof criterion.criterionId === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(criterion.criterionId) &&
        conditionOutcomes.includes(criterion.outcome) && verificationMethods.has(criterion.verification) &&
        isDiscountBps(criterion.discountBps))) return null;
  return {
    discountBps,
    criteria: criteria.map(({ criterionId, outcome, verification, discountBps: ruleDiscountBps }) => (
      { criterionId, outcome, verification, discountBps: ruleDiscountBps }
    )),
  };
}

function summarize({ method, range, evidenceCounts, cumulativeRate, condition }) {
  if (!methods.includes(method) || !isVnd(range?.minVnd) || !isVnd(range?.maxVnd) ||
      range.minVnd > range.maxVnd) return null;
  const counts = Object.fromEntries(kinds.flatMap(kind => {
    const count = evidenceCounts?.[kind];
    return Number.isSafeInteger(count) && count > 0 ? [[kind, count]] : [];
  }));
  if (!Object.keys(counts).length) return null;
  const summary = { method, range: { minVnd: range.minVnd, maxVnd: range.maxVnd }, evidenceCounts: counts };
  if (condition != null) {
    summary.condition = summarizeCondition(condition);
    if (!summary.condition) return null;
  }
  if (method === 'CUMULATIVE_DEPRECIATION') {
    if (!Number.isFinite(cumulativeRate) || cumulativeRate < 0 || cumulativeRate > 1) return null;
    summary.cumulativeRate = cumulativeRate;
  }
  return summary;
}

/** Builds the bounded request and checks the response for either AI provider. */
export function createValuationAnalysisPort(callProvider, { onInvalidResponse } = {}) {
  return {
    async explain(input) {
      try {
        const summary = summarize(input ?? {});
        if (!summary) return null;
        const sources = Object.keys(summary.evidenceCounts);
        const allowed = summary.condition ? [...sources, CONDITION_FACTOR] : sources;
        const instruction = summary.condition
          ? ' Include VEHICLE_CONDITION along with at least one evidenceCounts key. The range already accounts for condition.'
          : '';
        const messages = [
          { role: 'system', content: 'Select the factors that explain the calculated vehicle price. Return JSON with only a factors array. Use the allowed factor codes and never repeat a factor.' + instruction },
          { role: 'user', content: JSON.stringify(summary) },
        ];
        const content = await callProvider({ messages, schema: format(allowed) });
        if (content == null) return null;
        let result;
        try {
          result = JSON.parse(content);
        } catch {
          onInvalidResponse?.();
          return null;
        }
        const factors = result?.factors;
        if (!Array.isArray(factors) || factors.length === 0 || Object.keys(result).length !== 1 ||
            new Set(factors).size !== factors.length || factors.some(factor => !allowed.includes(factor)) ||
            !factors.some(factor => sources.includes(factor)) ||
            (summary.condition && !factors.includes(CONDITION_FACTOR))) {
          onInvalidResponse?.();
          return null;
        }
        return { factors };
      } catch {
        return null;
      }
    },
  };
}

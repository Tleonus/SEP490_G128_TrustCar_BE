import { AssessmentVerification } from './assessmentScore.js';

export const CONDITION_FACTOR = 'VEHICLE_CONDITION';
export const MAX_CONDITION_CRITERIA = 20;
export const BPS_PER_UNIT = 10000;
export const isDiscountBps = value => Number.isSafeInteger(value) && value >= 0 && value < BPS_PER_UNIT;
export const conditionOutcomes = Object.freeze(['PASS', 'FAIL', 'UNVERIFIED']);

const verificationMethods = new Set(Object.values(AssessmentVerification));
const isPrice = value => Number.isSafeInteger(value) && value > 0;

/** @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-007 */
export function applyConditionPricing(pricing, condition) {
  const { maxDiscountBps, criteria } = condition ?? {};
  if (!Array.isArray(criteria) || criteria.length === 0 || criteria.length > MAX_CONDITION_CRITERIA ||
      !isDiscountBps(maxDiscountBps) || !isPrice(pricing?.range?.minVnd) || !isPrice(pricing?.range?.maxVnd) ||
      pricing.range.minVnd > pricing.range.maxVnd) return null;

  if (!criteria.every(criterion => criterion &&
      typeof criterion.criterionId === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(criterion.criterionId) &&
      typeof criterion.label === 'string' && criterion.label.trim() &&
      verificationMethods.has(criterion.verification) && conditionOutcomes.includes(criterion.outcome) &&
      isDiscountBps(criterion.discountBps) && criterion.discountBps <= maxDiscountBps &&
      (criterion.discountBps === 0 ||
        (criterion.outcome === 'FAIL' && criterion.verification !== AssessmentVerification.IN_PERSON))) ||
      new Set(criteria.map(item => item.criterionId)).size !== criteria.length) return null;

  const discountBps = Math.min(maxDiscountBps, criteria.reduce((total, item) => total + item.discountBps, 0));
  const multiplier = BigInt(BPS_PER_UNIT - discountBps);
  const scale = vnd => Math.max(1, Number((BigInt(vnd) * multiplier + 5000n) / 10000n));
  return {
    ...pricing,
    range: { minVnd: scale(pricing.range.minVnd), maxVnd: scale(pricing.range.maxVnd) },
    condition: { discountBps, criteria },
  };
}

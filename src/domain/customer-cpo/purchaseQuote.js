import { calculatePurchaseCeiling } from './purchaseCeiling.js';

export const CustomerPriceType = Object.freeze({
  SALE_REFERENCE: 'SALE_REFERENCE',
  PURCHASE_REFERENCE: 'PURCHASE_REFERENCE',
});

const isNonNegativeVnd = value => Number.isSafeInteger(value) && value >= 0;

/**
 * Returns only the range that may be shown to the customer.
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-021
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-022
 */
export function calculateCustomerPurchaseRange(pricing, policy) {
  const { negotiationReserveVnd, rangeWidthVnd } = policy ?? {};
  if (!isNonNegativeVnd(negotiationReserveVnd) || !isNonNegativeVnd(rangeWidthVnd) ||
      !Array.isArray(pricing?.sources)) return null;

  const ceiling = calculatePurchaseCeiling({
    resalePriceVnd: pricing.range?.minVnd,
    outsideCostsVnd: policy.outsideCostsVnd,
    riskReserveVnd: policy.riskReserveVnd,
    targetProfitVnd: policy.targetProfitVnd,
    policyVersion: policy.version,
    resaleEvidenceIds: pricing.sources.map(source => source?.id),
  });
  if (ceiling.status !== 'AVAILABLE') return null;

  const maxVnd = ceiling.ceilingVnd - negotiationReserveVnd;
  if (maxVnd <= rangeWidthVnd) return null;
  return { minVnd: maxVnd - rangeWidthVnd, maxVnd };
}

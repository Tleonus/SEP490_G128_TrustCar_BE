const isId = value => typeof value === 'string' && value.length > 0 && value === value.trim();
const isPositiveVnd = value => Number.isSafeInteger(value) && value > 0;
const isNonNegativeVnd = value => Number.isSafeInteger(value) && value >= 0;
const unavailable = (reason, details = {}) => ({ status: 'UNAVAILABLE', reason, ...details });

const requiredAmounts = ['resalePriceVnd', 'outsideCostsVnd', 'riskReserveVnd', 'targetProfitVnd'];

/**
 * All monetary values are whole VND. The caller supplies the resale estimate,
 * its approved evidence references and the showroom's resolved policy amounts.
 * The recommended amount is the maximum compatible with the target profit.
 *
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-015
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-016
 */
export function calculatePurchaseCeiling(input) {
  const {
    resalePriceVnd, outsideCostsVnd, riskReserveVnd, targetProfitVnd,
    customerDesiredPriceVnd = null, policyVersion, resaleEvidenceIds,
  } = input ?? {};
  const amounts = { resalePriceVnd, outsideCostsVnd, riskReserveVnd, targetProfitVnd };
  const missingFields = requiredAmounts.filter(field => amounts[field] == null);
  if (policyVersion == null || policyVersion === '') missingFields.push('policyVersion');
  if (resaleEvidenceIds == null || (Array.isArray(resaleEvidenceIds) && resaleEvidenceIds.length === 0)) {
    missingFields.push('resaleEvidenceIds');
  }
  if (missingFields.length > 0) return unavailable('MISSING_INPUTS', { fields: missingFields });

  const invalidFields = [];
  if (!isPositiveVnd(resalePriceVnd)) invalidFields.push('resalePriceVnd');
  if (!isNonNegativeVnd(outsideCostsVnd)) invalidFields.push('outsideCostsVnd');
  if (!isNonNegativeVnd(riskReserveVnd)) invalidFields.push('riskReserveVnd');
  if (!Number.isSafeInteger(targetProfitVnd)) invalidFields.push('targetProfitVnd');
  if (customerDesiredPriceVnd !== null && !isPositiveVnd(customerDesiredPriceVnd)) {
    invalidFields.push('customerDesiredPriceVnd');
  }
  if (!isId(policyVersion)) invalidFields.push('policyVersion');
  if (!Array.isArray(resaleEvidenceIds) || !Array.from(resaleEvidenceIds).every(isId)) {
    invalidFields.push('resaleEvidenceIds');
  }
  if (invalidFields.length > 0) return unavailable('INVALID_INPUTS', { fields: invalidFields });

  const basis = { policyVersion, resaleEvidenceIds: [...new Set(resaleEvidenceIds)] };
  const breakdown = { ...amounts, customerDesiredPriceVnd };
  if (targetProfitVnd <= 0) return unavailable('NON_POSITIVE_TARGET_PROFIT', { basis, breakdown });

  const exactCeiling = BigInt(resalePriceVnd) - BigInt(outsideCostsVnd) - BigInt(riskReserveVnd) - BigInt(targetProfitVnd);
  if (exactCeiling <= 0n) return unavailable('NON_POSITIVE_CEILING', { basis, breakdown });

  const ceilingVnd = Number(exactCeiling);
  let customerPriceStatus = 'NOT_PROVIDED';
  if (customerDesiredPriceVnd !== null) {
    customerPriceStatus = customerDesiredPriceVnd > ceilingVnd ? 'ABOVE_CEILING' : 'WITHIN_CEILING';
  }
  return {
    status: 'AVAILABLE',
    ceilingVnd,
    recommendedPurchaseVnd: ceilingVnd,
    expectedProfitVnd: targetProfitVnd,
    customerPriceStatus,
    basis,
    breakdown,
  };
}

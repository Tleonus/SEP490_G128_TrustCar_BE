import { describe, expect, test } from '@jest/globals';
import { calculatePurchaseCeiling } from '../src/helpers/customer_cpo/domain/purchaseCeiling.js';

const input = Object.freeze({
  resalePriceVnd: 500000000,
  outsideCostsVnd: 30000000,
  riskReserveVnd: 10000000,
  targetProfitVnd: 40000000,
  policyVersion: 'showroom-policy-1',
  resaleEvidenceIds: Object.freeze(['showroom-price-1', 'market-price-1']),
});

describe('Customer CPO purchase ceiling', () => {
  test('computes AC-10 and preserves the basis, amounts and expected profit', () => {
    const result = calculatePurchaseCeiling({ ...input, customerDesiredPriceVnd: 450000000 });
    expect(result).toEqual({
      status: 'AVAILABLE',
      ceilingVnd: 420000000,
      recommendedPurchaseVnd: 420000000,
      expectedProfitVnd: 40000000,
      customerPriceStatus: 'ABOVE_CEILING',
      basis: { policyVersion: 'showroom-policy-1', resaleEvidenceIds: ['showroom-price-1', 'market-price-1'] },
      breakdown: {
        resalePriceVnd: 500000000, outsideCostsVnd: 30000000, riskReserveVnd: 10000000,
        targetProfitVnd: 40000000, customerDesiredPriceVnd: 450000000,
      },
    });
    expect(result.basis.resaleEvidenceIds).not.toBe(input.resaleEvidenceIds);
  });

  test.each([
    [undefined, 'NOT_PROVIDED'],
    [null, 'NOT_PROVIDED'],
    [350000000, 'WITHIN_CEILING'],
    [420000000, 'WITHIN_CEILING'],
    [420000001, 'ABOVE_CEILING'],
  ])('uses the customer price %s solely for negotiation status', (customerDesiredPriceVnd, customerPriceStatus) => {
    expect(calculatePurchaseCeiling({ ...input, customerDesiredPriceVnd })).toMatchObject({
      status: 'AVAILABLE', ceilingVnd: 420000000, recommendedPurchaseVnd: 420000000,
      expectedProfitVnd: 40000000, customerPriceStatus,
    });
  });

  test('lowers the ceiling on recalculation when post-inspection costs increase', () => {
    const before = calculatePurchaseCeiling({ ...input, customerDesiredPriceVnd: 410000000 });
    const after = calculatePurchaseCeiling({ ...input, outsideCostsVnd: 50000000, customerDesiredPriceVnd: 410000000 });
    expect(before).toMatchObject({ ceilingVnd: 420000000, customerPriceStatus: 'WITHIN_CEILING' });
    expect(after).toMatchObject({
      ceilingVnd: 400000000, recommendedPurchaseVnd: 400000000,
      expectedProfitVnd: 40000000, customerPriceStatus: 'ABOVE_CEILING',
    });
  });

  test('uses zero costs and a zero reserve as supplied values', () => {
    expect(calculatePurchaseCeiling({ ...input, outsideCostsVnd: 0, riskReserveVnd: 0 })).toMatchObject({
      status: 'AVAILABLE', ceilingVnd: 460000000, expectedProfitVnd: 40000000,
    });
  });

  test.each([
    ['resalePriceVnd', undefined],
    ['outsideCostsVnd', null],
    ['riskReserveVnd', undefined],
    ['targetProfitVnd', null],
    ['policyVersion', ''],
    ['resaleEvidenceIds', []],
  ])('reports missing %s without making a recommendation', (field, value) => {
    expect(calculatePurchaseCeiling({ ...input, [field]: value })).toEqual({
      status: 'UNAVAILABLE', reason: 'MISSING_INPUTS', fields: [field],
    });
  });

  test.each([
    ['resalePriceVnd', 0],
    ['outsideCostsVnd', -1],
    ['riskReserveVnd', 0.1],
    ['targetProfitVnd', '40000000'],
    ['customerDesiredPriceVnd', 0],
    ['resalePriceVnd', Number.MAX_SAFE_INTEGER + 1],
    ['policyVersion', ' '],
    ['resaleEvidenceIds', ['market-price-1', '']],
    ['resaleEvidenceIds', new Array(1)],
  ])('reports invalid %s without making a recommendation', (field, value) => {
    expect(calculatePurchaseCeiling({ ...input, [field]: value })).toEqual({
      status: 'UNAVAILABLE', reason: 'INVALID_INPUTS', fields: [field],
    });
  });

  test.each([0, -1])('handles a nonpositive target profit of %d separately', targetProfitVnd => {
    const result = calculatePurchaseCeiling({ ...input, targetProfitVnd });
    expect(result).toMatchObject({
      status: 'UNAVAILABLE', reason: 'NON_POSITIVE_TARGET_PROFIT', breakdown: { targetProfitVnd },
    });
    expect(result).not.toHaveProperty('recommendedPurchaseVnd');
  });

  test.each([450000000, 460000000])('does not recommend an amount when costs of %d leave a nonpositive ceiling',
    outsideCostsVnd => {
      const result = calculatePurchaseCeiling({ ...input, outsideCostsVnd });
      expect(result).toMatchObject({ status: 'UNAVAILABLE', reason: 'NON_POSITIVE_CEILING' });
      expect(result).not.toHaveProperty('recommendedPurchaseVnd');
    });

  test('uses exact VND arithmetic at the safe integer boundary', () => {
    const max = Number.MAX_SAFE_INTEGER;
    expect(calculatePurchaseCeiling({
      ...input, resalePriceVnd: max, outsideCostsVnd: max - 3, riskReserveVnd: 1, targetProfitVnd: 1,
    })).toMatchObject({ status: 'AVAILABLE', ceilingVnd: 1, recommendedPurchaseVnd: 1, expectedProfitVnd: 1 });
    expect(calculatePurchaseCeiling({
      ...input, resalePriceVnd: max, outsideCostsVnd: max, riskReserveVnd: max, targetProfitVnd: max,
    })).toMatchObject({ status: 'UNAVAILABLE', reason: 'NON_POSITIVE_CEILING' });
  });
});

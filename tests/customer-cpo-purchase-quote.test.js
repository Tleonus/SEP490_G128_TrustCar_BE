import { describe, expect, test } from '@jest/globals';
import { calculateCustomerPurchaseRange } from '../src/helpers/customer_cpo/domain/purchaseQuote.js';

const pricing = {
  range: { minVnd: 790_000_000, maxVnd: 820_000_000 },
  sources: [{ id: 'comparable-1' }],
};
const policy = {
  version: 'fixture-v1',
  outsideCostsVnd: 12_000_000,
  riskReserveVnd: 8_000_000,
  targetProfitVnd: 20_000_000,
  negotiationReserveVnd: 5_000_000,
  rangeWidthVnd: 10_000_000,
};

describe('Customer purchase quote range', () => {
  test('uses the lower resale price and stays below the 750m ceiling', () => {
    expect(calculateCustomerPurchaseRange(pricing, policy)).toEqual({ minVnd: 735_000_000, maxVnd: 745_000_000 });
  });

  test('accepts explicit zero costs and reserves', () => {
    expect(calculateCustomerPurchaseRange(pricing, { ...policy, outsideCostsVnd: 0, riskReserveVnd: 0,
      negotiationReserveVnd: 0 })).toEqual({ minVnd: 760_000_000, maxVnd: 770_000_000 });
  });

  test.each([
    { outsideCostsVnd: undefined }, { riskReserveVnd: undefined }, { negotiationReserveVnd: undefined },
    { rangeWidthVnd: undefined }, { targetProfitVnd: 0 }, { rangeWidthVnd: 745_000_000 },
    { negotiationReserveVnd: 751_000_000 },
  ])('rejects an incomplete or nonpositive quote (%j)', changes => {
    expect(calculateCustomerPurchaseRange(pricing, { ...policy, ...changes })).toBeNull();
  });

  test('requires evidence for the resale estimate', () => {
    expect(calculateCustomerPurchaseRange({ ...pricing, sources: [] }, policy)).toBeNull();
  });
});

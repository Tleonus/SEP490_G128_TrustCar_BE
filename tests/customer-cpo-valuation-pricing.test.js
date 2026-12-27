import { describe, expect, jest, test } from '@jest/globals';
import { estimateValuationPricing, ValuationPriceKind } from '../src/helpers/customer_cpo/domain/valuationPricing.js';

const { SHOWROOM_LISTING, COMPLETED_SALE, MARKET_ASKING, NEW_CAR_REFERENCE } = ValuationPriceKind;
const day = 24 * 60 * 60 * 1000;
const asOf = Date.parse('2026-11-30T00:00:00Z');
const vehicle = { modelId: 'mazda-3', year: 2021, mileageKm: 46000, region: 'HN', condition: 'GOOD' };
const sample = (overrides = {}) => ({
  id: 'listing-1', source: 'market-test', kind: MARKET_ASKING, priceBasis: 'FULL_PRICE',
  priceVnd: 520000000, observedAt: asOf - day, vehicle: { ...vehicle }, ...overrides,
});
const sale = sample({ id: 'sale-1', source: 'showroom', kind: COMPLETED_SALE, priceVnd: 490000000 });
const newCarReference = sample({ id: 'ref-1', source: 'new-price-test', kind: NEW_CAR_REFERENCE, priceVnd: 700000000 });
const depreciationRule = { id: 'rule-fixture', version: '2', cumulativeRate: 0.25 };

function fixture(overrides = {}) {
  const policy = {
    version: 'policy-test-1', minimumSamples: 2,
    sources: [
      { id: 'market-test', kind: MARKET_ASKING, maxAgeMs: 7 * day },
      { id: 'showroom', kind: SHOWROOM_LISTING, maxAgeMs: 14 * day },
      { id: 'showroom', kind: COMPLETED_SALE, maxAgeMs: 30 * day },
      { id: 'new-price-test', kind: NEW_CAR_REFERENCE, maxAgeMs: 60 * day },
    ],
    matchesVehicle: jest.fn((selected, comparable) =>
      comparable.vehicle.modelId === selected.modelId && Math.abs(comparable.vehicle.year - selected.year) <= 1 &&
      Math.abs(comparable.vehicle.mileageKm - selected.mileageKm) <= 10000 &&
      comparable.vehicle.region === selected.region && comparable.vehicle.condition === selected.condition &&
      comparable.priceVnd >= 300000000 && comparable.priceVnd <= 700000000),
    matchesNewCarReference: jest.fn((selected, reference) => selected.modelId === reference.vehicle.modelId),
    estimateRange: jest.fn((_selected, comparablePrices) => ({
      minVnd: Math.min(...comparablePrices.map(({ priceVnd }) => priceVnd)),
      maxVnd: Math.max(...comparablePrices.map(({ priceVnd }) => priceVnd)),
    })),
    ...overrides,
  };
  return { policy, estimate: (input = {}) => estimateValuationPricing({ vehicle, asOf, policy, ...input }) };
}

describe('Customer CPO reference pricing', () => {
  test('passes eligible samples to the supplied algorithm and keeps market, listed and sold prices distinct', () => {
    const { estimate, policy } = fixture();
    const listing = sample({ id: sale.id, source: 'showroom', kind: SHOWROOM_LISTING, priceVnd: 505000000 });
    const market = sample();
    expect(estimate({ samples: [market, sale, listing], newCarReference, depreciationRule })).toEqual({
      status: 'ESTIMATED', method: 'COMPARABLE_VEHICLES', range: { minVnd: 490000000, maxVnd: 520000000 },
      asOf, policyVersion: policy.version, sampleCount: 3,
      sources: [
        { id: market.id, source: market.source, kind: MARKET_ASKING, priceVnd: 520000000, observedAt: market.observedAt },
        { id: sale.id, source: sale.source, kind: COMPLETED_SALE, priceVnd: 490000000, observedAt: sale.observedAt },
        { id: listing.id, source: listing.source, kind: SHOWROOM_LISTING, priceVnd: 505000000, observedAt: listing.observedAt },
      ],
    });
    expect(policy.estimateRange).toHaveBeenCalledWith(vehicle, [market, sale, listing]);
    expect(policy.matchesNewCarReference).not.toHaveBeenCalled();
  });

  test('filters unsupported kinds and providers, deposits, installments, stale, future and mismatched prices', () => {
    const { estimate, policy } = fixture();
    const market = sample({ observedAt: asOf - 7 * day });
    const rows = [market, sale,
      sample({ id: 'unknown-source', source: 'unknown' }),
      sample({ id: 'wrong-kind', kind: COMPLETED_SALE }),
      sample({ id: 'deposit', priceBasis: 'DEPOSIT' }),
      sample({ id: 'installment', priceBasis: 'INSTALLMENT' }),
      sample({ id: 'no-basis', priceBasis: undefined }),
      sample({ id: 'old', observedAt: asOf - 7 * day - 1 }),
      sample({ id: 'future', observedAt: asOf + 1 }),
      sample({ id: 'invalid-time', observedAt: NaN }),
      sample({ id: 'invalid-price', priceVnd: '520000000' }),
      sample({ id: 'different-region', vehicle: { ...vehicle, region: 'HCM' } }),
      sample({ id: 'outside-policy-band', priceVnd: 900000000 }), newCarReference];

    expect(estimate({ samples: rows })).toMatchObject({ method: 'COMPARABLE_VEHICLES', sampleCount: 2 });
    expect(policy.estimateRange).toHaveBeenCalledWith(vehicle, [market, sale]);
  });

  test('counts repeated observations of the same source, kind and id once and uses the most recent', () => {
    const { estimate, policy } = fixture();
    const old = sample({ observedAt: asOf - 3 * day, priceVnd: 535000000 });
    const recent = sample();
    expect(estimate({ samples: [old, recent, recent, sale] })).toMatchObject({ sampleCount: 2 });
    expect(policy.estimateRange).toHaveBeenCalledWith(vehicle, [recent, sale]);
  });

  test('requires the configured minimum number of TrustCar samples when market asking prices are available', () => {
    const { estimate, policy } = fixture({ minimumSamples: 3, minimumInternalSamples: 1 });
    const marketTwo = sample({ id: 'market-2', priceVnd: 510000000 });
    const showroomListing = sample({ id: 'showroom-1', source: 'showroom', kind: SHOWROOM_LISTING,
      priceVnd: 505000000 });
    expect(estimate({ samples: [sample(), marketTwo, sale] })).toMatchObject({
      status: 'ESTIMATED', method: 'COMPARABLE_VEHICLES', sampleCount: 3,
    });

    policy.estimateRange.mockClear();
    expect(estimate({ samples: [sample(), marketTwo, sample({ id: 'market-3' })] })).toEqual({
      status: 'UNAVAILABLE', reason: 'INSUFFICIENT_PRICING_DATA', sampleCount: 3,
    });
    expect(policy.estimateRange).not.toHaveBeenCalled();
    expect(estimate({ samples: [sample(), marketTwo, showroomListing] })).toMatchObject({
      status: 'ESTIMATED', method: 'COMPARABLE_VEHICLES', sampleCount: 3,
    });
  });

  test('uses an approved new car reference and the cumulative rule if the unique samples are insufficient', () => {
    const { estimate, policy } = fixture();
    expect(estimate({ samples: [sample(), sample()], newCarReference, depreciationRule })).toEqual({
      status: 'ESTIMATED', method: 'CUMULATIVE_DEPRECIATION', range: { minVnd: 525000000, maxVnd: 525000000 },
      asOf, policyVersion: policy.version, sampleCount: 1,
      sources: [{ id: newCarReference.id, source: newCarReference.source, kind: NEW_CAR_REFERENCE,
        priceVnd: newCarReference.priceVnd, observedAt: newCarReference.observedAt }],
      depreciation: depreciationRule,
    });
    expect(policy.estimateRange).not.toHaveBeenCalled();
  });

  test.each([[0, 700000000], [1, 0]])('handles the cumulative rate boundary %s', (cumulativeRate, priceVnd) => {
    const { estimate } = fixture();
    expect(estimate({ newCarReference, depreciationRule: { ...depreciationRule, cumulativeRate } })).toMatchObject({
      status: 'ESTIMATED', range: { minVnd: priceVnd, maxVnd: priceVnd },
    });
  });

  test.each([
    ['missing reference', undefined, depreciationRule],
    ['unapproved source', { ...newCarReference, source: 'unknown' }, depreciationRule],
    ['used asking price', sample(), depreciationRule],
    ['different model', { ...newCarReference, vehicle: { ...vehicle, modelId: 'different' } }, depreciationRule],
    ['stale reference', { ...newCarReference, observedAt: asOf - 61 * day }, depreciationRule],
    ['missing rule', newCarReference, undefined],
    ['annual rate only', newCarReference, { id: 'rule', version: '2', annualRate: 0.05 }],
    ['out-of-range cumulative rate', newCarReference, { ...depreciationRule, cumulativeRate: 1.01 }],
  ])('returns insufficient data for %s', (_name, reference, rule) => {
    const { estimate } = fixture();
    expect(estimate({ newCarReference: reference, depreciationRule: rule })).toEqual({
      status: 'UNAVAILABLE', reason: 'INSUFFICIENT_PRICING_DATA', sampleCount: 0,
    });
  });

  test.each([{ minVnd: 2, maxVnd: 1 }, { minVnd: 0, maxVnd: 1 }, { minVnd: 1, maxVnd: Infinity }])(
    'rejects malformed algorithm output', (range) => {
      const { estimate } = fixture({ estimateRange: () => range });
      expect(estimate({ samples: [sample(), sale], newCarReference, depreciationRule })).toEqual({
        status: 'UNAVAILABLE', reason: 'VALUATION_CALCULATION_FAILED', sampleCount: 2,
      });
    },
  );

  test('keeps algorithm failure details out of the result', () => {
    const { estimate } = fixture({ estimateRange() { throw new Error('algorithm internal detail'); } });
    expect(estimate({ samples: [sample(), sale] })).toEqual({
      status: 'UNAVAILABLE', reason: 'VALUATION_CALCULATION_FAILED', sampleCount: 2,
    });
  });

  test('fails closed if policy or pricing time is missing', () => {
    const { estimate } = fixture();
    expect(estimate({ policy: null })).toMatchObject({ status: 'UNAVAILABLE', reason: 'VALUATION_POLICY_UNAVAILABLE' });
    expect(estimate({ asOf: undefined })).toMatchObject({ status: 'UNAVAILABLE', reason: 'VALUATION_INPUT_INVALID' });
  });
});

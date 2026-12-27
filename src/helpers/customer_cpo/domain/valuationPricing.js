export const ValuationPriceKind = Object.freeze({
  SHOWROOM_LISTING: 'SHOWROOM_LISTING',
  COMPLETED_SALE: 'COMPLETED_SALE',
  MARKET_ASKING: 'MARKET_ASKING',
  NEW_CAR_REFERENCE: 'NEW_CAR_REFERENCE',
});

const { NEW_CAR_REFERENCE } = ValuationPriceKind;
const priceKinds = new Set(Object.values(ValuationPriceKind));
const isText = value => typeof value === 'string' && value.trim().length > 0;
const isPositiveInteger = value => Number.isSafeInteger(value) && value > 0;
const isNonnegativeInteger = value => Number.isSafeInteger(value) && value >= 0;
const isTimestamp = value => isNonnegativeInteger(value) && value <= 8.64e15;
const sourceKey = (source, kind) => JSON.stringify([source, kind]);

function indexSources(sources) {
  if (!Array.isArray(sources) || sources.length === 0) return null;
  const byKey = new Map();
  for (const source of sources) {
    if (!isText(source?.id) || !priceKinds.has(source.kind) || !isNonnegativeInteger(source.maxAgeMs)) return null;
    const key = sourceKey(source.id, source.kind);
    if (byKey.has(key)) return null;
    byKey.set(key, source.maxAgeMs);
  }
  return byKey;
}

function qualifies(sample, sources, asOf) {
  if (!isText(sample?.id) || !isText(sample.source) || !isPositiveInteger(sample.priceVnd) ||
      sample.priceBasis !== 'FULL_PRICE' || !isTimestamp(sample.observedAt) || sample.observedAt > asOf) return false;
  const maxAgeMs = sources.get(sourceKey(sample.source, sample.kind));
  return maxAgeMs !== undefined && asOf - sample.observedAt <= maxAgeMs;
}

function comparableSamples(samples, vehicle, policy, sources, asOf) {
  const unique = new Map();
  for (const sample of samples) {
    if (sample?.kind === NEW_CAR_REFERENCE || !qualifies(sample, sources, asOf) ||
        !policy.matchesVehicle(vehicle, sample)) continue;
    const key = JSON.stringify([sample.source, sample.kind, sample.id]);
    if (!unique.has(key) || unique.get(key).observedAt < sample.observedAt) unique.set(key, sample);
  }
  return [...unique.values()];
}

function priceEvidence({ id, source, kind, priceVnd, observedAt }) {
  return { id, source, kind, priceVnd, observedAt };
}

const unavailable = (reason, sampleCount = 0) => ({ status: 'UNAVAILABLE', reason, sampleCount });

function depreciatedPrice(reference, rule, vehicle, policy, sources, asOf, metadata) {
  if (reference?.kind !== NEW_CAR_REFERENCE || !qualifies(reference, sources, asOf) ||
      !policy.matchesNewCarReference(vehicle, reference) || !isText(rule?.id) || !isText(rule.version) ||
      !Number.isFinite(rule.cumulativeRate) || rule.cumulativeRate < 0 || rule.cumulativeRate > 1) {
    return unavailable('INSUFFICIENT_PRICING_DATA', metadata.sampleCount);
  }

  const priceVnd = Math.round(reference.priceVnd * (1 - rule.cumulativeRate));
  return { status: 'ESTIMATED', method: 'CUMULATIVE_DEPRECIATION', range: { minVnd: priceVnd, maxVnd: priceVnd },
    ...metadata, sources: [priceEvidence(reference)],
    depreciation: { id: rule.id, version: rule.version, cumulativeRate: rule.cumulativeRate } };
}

/**
 * Prices are normalized whole VND, observedAt and asOf are epoch milliseconds.
 * The caller supplies an approved policy and the applicable, versioned cumulative
 * depreciation rule. Source approval binds the provider to a specific price kind.
 * The range algorithm and vehicle matchers are synchronous domain functions.
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-007
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-008
 */
export function estimateValuationPricing({ vehicle, samples = [], policy, asOf, newCarReference, depreciationRule }) {
  const sources = indexSources(policy?.sources);
  if (!sources || !isText(policy.version) || !isPositiveInteger(policy.minimumSamples) ||
      (policy.minimumInternalSamples !== undefined &&
        (!Number.isSafeInteger(policy.minimumInternalSamples) || policy.minimumInternalSamples < 0)) ||
      typeof policy.matchesVehicle !== 'function' || typeof policy.estimateRange !== 'function') {
    return unavailable('VALUATION_POLICY_UNAVAILABLE');
  }
  if (vehicle == null || !isTimestamp(asOf) || !Array.isArray(samples)) return unavailable('VALUATION_INPUT_INVALID');

  let count = 0;
  try {
    const comparables = comparableSamples(samples, vehicle, policy, sources, asOf);
    count = comparables.length;
    const metadata = { asOf, policyVersion: policy.version, sampleCount: count };
    const internalCount = comparables.filter(sample => (
      sample.kind === ValuationPriceKind.SHOWROOM_LISTING || sample.kind === ValuationPriceKind.COMPLETED_SALE
    )).length;
    if (count < policy.minimumSamples || internalCount < (policy.minimumInternalSamples ?? 0)) {
      if (typeof policy.matchesNewCarReference !== 'function') return unavailable('INSUFFICIENT_PRICING_DATA', count);
      return depreciatedPrice(newCarReference, depreciationRule, vehicle, policy, sources, asOf, metadata);
    }

    const usedSources = comparables.map(priceEvidence);
    const range = policy.estimateRange(vehicle, comparables);
    if (!isPositiveInteger(range?.minVnd) || !isPositiveInteger(range?.maxVnd) || range.minVnd > range.maxVnd) {
      return unavailable('VALUATION_CALCULATION_FAILED', count);
    }
    return { status: 'ESTIMATED', method: 'COMPARABLE_VEHICLES', range: { minVnd: range.minVnd, maxVnd: range.maxVnd },
      ...metadata, sources: usedSources };
  } catch {
    return unavailable('VALUATION_CALCULATION_FAILED', count);
  }
}

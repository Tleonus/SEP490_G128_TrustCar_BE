import { Permissions } from '../../constants/appConstants.js';
import { calculatePurchaseCeiling } from '../../domain/customer-cpo/purchaseCeiling.js';
import { estimateValuationPricing, ValuationPriceKind } from '../../domain/customer-cpo/valuationPricing.js';

const versionPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const fieldPattern = /^[A-Za-z0-9_-]{1,120}$/;
const isId = value => typeof value === 'string' && versionPattern.test(value);
const unavailable = reason => ({ status: 'UNAVAILABLE', reason });
const proposalError = (code, statusCode, message) => Object.assign(new Error(message), { code, statusCode });
const invalidInput = () => proposalError('VALIDATION_ERROR', 422, 'Thông tin đề xuất thu mua không hợp lệ.');

function normalizeCommand(command) {
  const { requestId, vehicle, outsideCosts, customerDesiredPriceVnd = null } = command ?? {};
  const costsProvided = outsideCosts !== undefined && outsideCosts !== null;
  if (!isId(requestId) || !vehicle || typeof vehicle !== 'object' || Array.isArray(vehicle) ||
      (costsProvided && (!Array.isArray(outsideCosts) || outsideCosts.length > 20)) ||
      (customerDesiredPriceVnd !== null && (!Number.isSafeInteger(customerDesiredPriceVnd) || customerDesiredPriceVnd <= 0))) {
    throw invalidInput();
  }

  const { make, model, variant, year, mileage } = vehicle;
  if (typeof make !== 'string' || !make.trim() || make.trim().length > 60 ||
      typeof model !== 'string' || !model.trim() || model.trim().length > 100 ||
      (variant !== undefined && variant !== null &&
        (typeof variant !== 'string' || !variant.trim() || variant.trim().length > 100)) ||
      !Number.isSafeInteger(year) || year < 1900 || year > new Date().getUTCFullYear() + 1 ||
      !Number.isSafeInteger(mileage) || mileage < 0) throw invalidInput();

  const missingCosts = !costsProvided || outsideCosts.length === 0;
  let totalCosts = 0n;
  const normalizedCosts = (missingCosts ? [] : outsideCosts).map(cost => {
    if (!cost || typeof cost !== 'object' || Array.isArray(cost) ||
        typeof cost.code !== 'string' || !fieldPattern.test(cost.code) ||
        !Number.isSafeInteger(cost.amountVnd) || cost.amountVnd < 0 ||
        !isId(cost.evidenceRef)) throw invalidInput();
    totalCosts += BigInt(cost.amountVnd);
    return { code: cost.code, amountVnd: cost.amountVnd, evidenceRef: cost.evidenceRef };
  });
  if (totalCosts > BigInt(Number.MAX_SAFE_INTEGER)) throw invalidInput();

  return {
    requestId,
    vehicle: { make: make.trim(), model: model.trim(), ...(variant == null ? {} : { variant: variant.trim() }), year, mileage },
    outsideCosts: normalizedCosts,
    outsideCostsVnd: missingCosts ? null : Number(totalCosts),
    missingCosts,
    customerDesiredPriceVnd,
  };
}

function resalePriceFor(range, strategy) {
  if (strategy === 'LOWER_BOUND') return range.minVnd;
  if (strategy === 'UPPER_BOUND') return range.maxVnd;
  if (strategy === 'MIDPOINT') return Number((BigInt(range.minVnd) + BigInt(range.maxVnd)) / 2n);
  return null;
}

function validPolicy(policy) {
  return isId(policy?.version) && isId(policy?.valuationPolicyVersion) &&
    Number.isSafeInteger(policy.targetProfitVnd) && policy.targetProfitVnd > 0 &&
    Number.isSafeInteger(policy.riskReserveVnd) && policy.riskReserveVnd >= 0 &&
    ['LOWER_BOUND', 'MIDPOINT', 'UPPER_BOUND'].includes(policy.resalePriceStrategy);
}

/**
 * Computes and snapshots a staff-only purchase proposal. Resale pricing and
 * margin settings always come from server-side policy and source ports.
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-015
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-016
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-017
 */
export function createComputePurchaseProposal({ policies, prices, proposals, now = Date.now }) {
  if (![policies, prices, proposals].every(Boolean) ||
      typeof policies.findCurrent !== 'function' || typeof prices.load !== 'function' ||
      typeof proposals.createIfAbsent !== 'function' || typeof now !== 'function') {
    throw new TypeError('Purchase proposal dependencies are required.');
  }

  return async function computePurchaseProposal(actor, command) {
    if (!isId(actor?.id)) throw proposalError('UNAUTHENTICATED', 401, 'Vui lòng đăng nhập.');
    if (!Array.isArray(actor.permissions) || !actor.permissions.includes(Permissions.CUSTOMER_CPO_PURCHASE_PROPOSAL)) {
      throw proposalError('FORBIDDEN', 403, 'Bạn không có quyền xem đề xuất thu mua.');
    }
    const input = normalizeCommand(command);
    if (input.missingCosts) return unavailable('PURCHASE_COSTS_UNAVAILABLE');

    let policy;
    try {
      policy = await policies.findCurrent();
    } catch {
      return unavailable('PURCHASE_POLICY_UNAVAILABLE');
    }
    if (!validPolicy(policy)) return unavailable('PURCHASE_POLICY_UNAVAILABLE');

    const asOf = now();
    let pricing;
    try {
      const data = await prices.load({
        vehicle: structuredClone(input.vehicle), policyVersion: policy.valuationPolicyVersion, asOf,
      });
      if (data?.policy?.version !== policy.valuationPolicyVersion) {
        return unavailable('VALUATION_POLICY_UNAVAILABLE');
      }
      pricing = estimateValuationPricing({ ...data, vehicle: input.vehicle, asOf });
    } catch {
      return unavailable('VALUATION_PRICING_UNAVAILABLE');
    }
    if (pricing.status !== 'ESTIMATED') return unavailable(pricing.reason ?? 'VALUATION_PRICING_UNAVAILABLE');

    const marketOnly = pricing.sources.every(source => source.kind === ValuationPriceKind.MARKET_ASKING);
    const resalePriceStrategy = marketOnly ? 'LOWER_BOUND' : policy.resalePriceStrategy;
    const resalePriceVnd = resalePriceFor(pricing.range, resalePriceStrategy);
    if (!Number.isSafeInteger(resalePriceVnd) || resalePriceVnd <= 0) {
      return unavailable('PURCHASE_POLICY_UNAVAILABLE');
    }
    const resaleEvidenceIds = pricing.sources.map(source => source.id);
    const result = calculatePurchaseCeiling({
      resalePriceVnd,
      outsideCostsVnd: input.outsideCostsVnd,
      riskReserveVnd: policy.riskReserveVnd,
      targetProfitVnd: policy.targetProfitVnd,
      customerDesiredPriceVnd: input.customerDesiredPriceVnd,
      policyVersion: policy.version,
      resaleEvidenceIds,
    });
    if (result.status !== 'AVAILABLE') return result;

    const createdAt = new Date(asOf);
    if (!Number.isFinite(createdAt.getTime())) return unavailable('PURCHASE_PROPOSAL_UNAVAILABLE');
    const snapshot = {
      vehicle: input.vehicle,
      outsideCosts: input.outsideCosts,
      purchasePolicy: {
        version: policy.version,
        valuationPolicyVersion: policy.valuationPolicyVersion,
        resalePriceStrategy,
        targetProfitVnd: policy.targetProfitVnd,
        riskReserveVnd: policy.riskReserveVnd,
      },
      resaleEstimate: {
        priceVnd: resalePriceVnd,
        range: { ...pricing.range },
        method: pricing.method,
        asOf: pricing.asOf,
        policyVersion: pricing.policyVersion,
        sources: pricing.sources.map(({ id, source, kind, priceVnd, observedAt }) => ({
          id, source, kind, priceVnd, observedAt,
        })),
      },
      proposal: result,
      createdAt,
    };

    return proposals.createIfAbsent({
      actorId: actor.id,
      requestId: input.requestId,
      input: {
        vehicle: input.vehicle,
        outsideCosts: input.outsideCosts,
        customerDesiredPriceVnd: input.customerDesiredPriceVnd,
      },
      snapshot,
    });
  };
}

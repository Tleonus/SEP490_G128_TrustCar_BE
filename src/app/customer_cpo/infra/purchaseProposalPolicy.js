const policyVersionPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const resaleStrategies = new Set(['LOWER_BOUND', 'MIDPOINT', 'UPPER_BOUND']);

function isPolicy(policy) {
  return policy && typeof policy === 'object' && !Array.isArray(policy) &&
    typeof policy.version === 'string' && policyVersionPattern.test(policy.version) &&
    typeof policy.valuationPolicyVersion === 'string' && policyVersionPattern.test(policy.valuationPolicyVersion) &&
    Number.isSafeInteger(policy.targetProfitVnd) && policy.targetProfitVnd > 0 &&
    Number.isSafeInteger(policy.riskReserveVnd) && policy.riskReserveVnd >= 0 &&
    resaleStrategies.has(policy.resalePriceStrategy);
}

/** Reads a versioned server-side showroom policy. No monetary defaults are supplied. */
export function createPurchaseProposalPolicy({ config } = {}) {
  if (!isPolicy(config)) throw new TypeError('Invalid customer CPO purchase proposal policy.');
  const policy = Object.freeze({
    version: config.version,
    valuationPolicyVersion: config.valuationPolicyVersion,
    targetProfitVnd: config.targetProfitVnd,
    riskReserveVnd: config.riskReserveVnd,
    resalePriceStrategy: config.resalePriceStrategy,
  });

  return {
    async findCurrent() {
      return { ...policy };
    },
  };
}

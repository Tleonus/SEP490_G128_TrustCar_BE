import { describe, expect, jest, test } from '@jest/globals';
import { Permissions, ROLE_PERMISSIONS, Roles } from '../src/constants/appConstants.js';
import { ValuationPriceKind } from '../src/helpers/customer_cpo/domain/valuationPricing.js';
import { createPurchaseProposalPolicy } from '../src/helpers/customer_cpo/purchaseProposalPolicy.js';
import { createPurchaseProposalRepository } from '../src/repositories/customer_cpo/purchaseProposalRepository.js';
import { createComputePurchaseProposal } from '../src/helpers/customer_cpo/usecases/computePurchaseProposal.js';

const asOf = Date.parse('2026-11-30T12:00:00Z');
const actor = { id: 'admin-1', permissions: [Permissions.CUSTOMER_CPO_PURCHASE_PROPOSAL] };
const vehicle = { make: ' Toyota ', model: ' Camry ', variant: ' 2.5Q ', year: 2021, mileage: 46000 };
const outsideCosts = [{ code: 'REPAIR', amountVnd: 50000000, evidenceRef: 'invoice-1' }];
const command = { requestId: 'request-1', vehicle, outsideCosts, customerDesiredPriceVnd: 700000000 };
const policy = Object.freeze({
  version: 'purchase-policy-v3', valuationPolicyVersion: 'valuation-v8',
  targetProfitVnd: 50000000, riskReserveVnd: 20000000, resalePriceStrategy: 'LOWER_BOUND',
});

function pricingData(overrides = {}) {
  const sources = [
    { id: 'showroom-inventory', kind: ValuationPriceKind.SHOWROOM_LISTING, maxAgeMs: 30 * 86400000 },
    { id: 'reefapi-chotot', kind: ValuationPriceKind.MARKET_ASKING, maxAgeMs: 7 * 86400000 },
  ];
  const samples = [
    { id: 'car-1', source: 'showroom-inventory', kind: ValuationPriceKind.SHOWROOM_LISTING,
      priceBasis: 'FULL_PRICE', priceVnd: 820000000, observedAt: asOf - 1000,
      make: 'Toyota', model: 'Camry', variant: '2.5Q', year: 2021, mileage: 46000 },
    { id: 'market-1', source: 'reefapi-chotot', kind: ValuationPriceKind.MARKET_ASKING,
      priceBasis: 'FULL_PRICE', priceVnd: 880000000, observedAt: asOf - 1000,
      make: 'Toyota', model: 'Camry', variant: '2.5Q', year: 2021, mileage: 46000 },
  ];
  const pricing = {
    version: 'valuation-v8', minimumSamples: 2, minimumInternalSamples: 1, sources,
    matchesVehicle: (requested, sample) => requested.make === sample.make && requested.model === sample.model &&
      requested.variant === sample.variant && requested.year === sample.year && requested.mileage === sample.mileage,
    estimateRange: () => ({ minVnd: 800000000, maxVnd: 900000000 }),
  };
  return { policy: pricing, samples, ...overrides };
}

function makeUseCase({ currentPolicy = policy, data = pricingData(), save = jest.fn(async ({ snapshot }) => ({
  ...snapshot, id: 'proposal-1',
})), now = () => asOf } = {}) {
  return {
    compute: createComputePurchaseProposal({
      policies: { findCurrent: async () => currentPolicy },
      prices: { load: async () => data },
      proposals: { createIfAbsent: save }, now,
    }),
    save,
  };
}

describe('Customer CPO purchase proposal policy', () => {
  test('returns a copy of the explicit versioned policy and does not set monetary defaults', async () => {
    const configured = createPurchaseProposalPolicy({ config: policy });
    const result = await configured.findCurrent();
    expect(result).toEqual(policy);
    expect(result).not.toBe(policy);
  });

  test.each([
    [{ ...policy, targetProfitVnd: 0 }],
    [{ ...policy, riskReserveVnd: -1 }],
    [{ ...policy, resalePriceStrategy: undefined }],
    [{ ...policy, version: '' }],
    [null],
  ])('rejects incomplete or unsafe policy configuration', invalid => {
    expect(() => createPurchaseProposalPolicy({ config: invalid })).toThrow(TypeError);
  });

  test('grants the new permission to Admin by default, not Sales Staff or Inspectors', () => {
    expect(ROLE_PERMISSIONS[Roles.MANAGER]).toContain(Permissions.CUSTOMER_CPO_PURCHASE_PROPOSAL);
    expect(ROLE_PERMISSIONS[Roles.SALES_STAFF]).not.toContain(Permissions.CUSTOMER_CPO_PURCHASE_PROPOSAL);
    expect(ROLE_PERMISSIONS[Roles.INSPECTOR_STAFF]).not.toContain(Permissions.CUSTOMER_CPO_PURCHASE_PROPOSAL);
  });
});

describe('Customer CPO purchase proposal use case', () => {
  test('derives resale from approved TrustCar and market samples, subtracts policy margins, and snapshots evidence', async () => {
    const { compute, save } = makeUseCase();
    const result = await compute(actor, command);

    expect(result).toMatchObject({
      id: 'proposal-1',
      vehicle: { make: 'Toyota', model: 'Camry', variant: '2.5Q', year: 2021, mileage: 46000 },
      purchasePolicy: { version: 'purchase-policy-v3', valuationPolicyVersion: 'valuation-v8',
        resalePriceStrategy: 'LOWER_BOUND', targetProfitVnd: 50000000, riskReserveVnd: 20000000 },
      resaleEstimate: { priceVnd: 800000000, range: { minVnd: 800000000, maxVnd: 900000000 },
        policyVersion: 'valuation-v8' },
      proposal: { status: 'AVAILABLE', ceilingVnd: 680000000, expectedProfitVnd: 50000000,
        customerPriceStatus: 'ABOVE_CEILING' },
    });
    expect(result.resaleEstimate.sources.map(source => source.id)).toEqual(['car-1', 'market-1']);
    expect(result.createdAt).toEqual(new Date(asOf));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      actorId: actor.id, requestId: 'request-1',
      input: expect.objectContaining({ customerDesiredPriceVnd: 700000000 }),
    }));
    expect(save.mock.calls[0][0].snapshot.proposal.breakdown).toMatchObject({
      resalePriceVnd: 800000000, outsideCostsVnd: 50000000, riskReserveVnd: 20000000,
      targetProfitVnd: 50000000,
    });
  });

  test('uses the configured midpoint exactly with integer VND arithmetic', async () => {
    const { compute } = makeUseCase({ currentPolicy: { ...policy, resalePriceStrategy: 'MIDPOINT' } });
    const result = await compute(actor, command);
    expect(result.resaleEstimate.priceVnd).toBe(850000000);
    expect(result.proposal.ceilingVnd).toBe(730000000);
  });

  test('applies the lower market bound and subtracts costs, reserve and profit when only asking prices are accepted', async () => {
    const data = pricingData();
    const market = data.samples[1];
    data.samples = [market, { ...market, id: 'market-2' }];
    data.policy.minimumInternalSamples = 0;
    const { compute } = makeUseCase({ currentPolicy: { ...policy, resalePriceStrategy: 'UPPER_BOUND' }, data });
    const result = await compute(actor, command);

    expect(result).toMatchObject({
      purchasePolicy: { resalePriceStrategy: 'LOWER_BOUND' },
      resaleEstimate: { priceVnd: 800000000 },
      proposal: { status: 'AVAILABLE', ceilingVnd: 680000000, expectedProfitVnd: 50000000 },
    });
  });

  test('fails closed when actor lacks the dedicated permission', async () => {
    const { compute, save } = makeUseCase();
    await expect(compute({ id: 'staff-1', permissions: [] }, command)).rejects.toMatchObject({
      code: 'FORBIDDEN', statusCode: 403,
    });
    expect(save).not.toHaveBeenCalled();
  });

  test('requires an authenticated actor', async () => {
    const { compute } = makeUseCase();
    await expect(compute(null, command)).rejects.toMatchObject({ code: 'UNAUTHENTICATED', statusCode: 401 });
  });

  test.each([
    [{ ...command, outsideCosts: [{ code: 'REPAIR', amountVnd: 100, evidenceRef: '' }] }],
    [{ ...command, outsideCosts: [{ code: 'REPAIR', amountVnd: -1, evidenceRef: 'receipt-1' }] }],
    [{ ...command, outsideCosts: [
      { code: 'A', amountVnd: Number.MAX_SAFE_INTEGER, evidenceRef: 'receipt-1' },
      { code: 'B', amountVnd: 1, evidenceRef: 'receipt-2' },
    ] }],
    [{ ...command, customerDesiredPriceVnd: 0 }],
  ])('rejects invalid request fields before pricing or saving', async invalid => {
    const { compute, save } = makeUseCase();
    await expect(compute(actor, invalid)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 422 });
    expect(save).not.toHaveBeenCalled();
  });

  test.each([
    ['omitted', input => { const copy = { ...input }; delete copy.outsideCosts; return copy; }],
    ['empty', input => ({ ...input, outsideCosts: [] })],
  ])('returns unavailable when cost evidence is %s', async (_label, makeInput) => {
    const { compute, save } = makeUseCase();
    await expect(compute(actor, makeInput(command))).resolves.toEqual({
      status: 'UNAVAILABLE', reason: 'PURCHASE_COSTS_UNAVAILABLE',
    });
    expect(save).not.toHaveBeenCalled();
  });

  test('accepts an explicitly declared zero VND cost with evidence', async () => {
    const { compute } = makeUseCase();
    const result = await compute(actor, {
      ...command, outsideCosts: [{ code: 'NO_REPAIR', amountVnd: 0, evidenceRef: 'inspection-1' }],
    });
    expect(result.proposal).toMatchObject({ status: 'AVAILABLE', ceilingVnd: 730000000 });
    expect(result.outsideCosts).toEqual([{ code: 'NO_REPAIR', amountVnd: 0, evidenceRef: 'inspection-1' }]);
  });

  test('uses only a version-matched server policy and returns unavailable if it is missing', async () => {
    const mismatch = makeUseCase({ currentPolicy: null });
    await expect(mismatch.compute(actor, command)).resolves.toEqual({
      status: 'UNAVAILABLE', reason: 'PURCHASE_POLICY_UNAVAILABLE',
    });
    expect(mismatch.save).not.toHaveBeenCalled();

    const pricingMismatch = makeUseCase({ data: pricingData({ policy: { version: 'different-version' } }) });
    await expect(pricingMismatch.compute(actor, command)).resolves.toEqual({
      status: 'UNAVAILABLE', reason: 'VALUATION_POLICY_UNAVAILABLE',
    });
    expect(pricingMismatch.save).not.toHaveBeenCalled();
  });

  test('does not persist if market and internal samples cannot support an estimate', async () => {
    const { compute, save } = makeUseCase({ data: pricingData({ samples: [] }) });
    await expect(compute(actor, command)).resolves.toMatchObject({ status: 'UNAVAILABLE' });
    expect(save).not.toHaveBeenCalled();
  });

  test('does not return or persist a ceiling when expected profit cannot be preserved', async () => {
    const { compute, save } = makeUseCase({
      data: pricingData({
        policy: { ...pricingData().policy, estimateRange: () => ({ minVnd: 100000000, maxVnd: 100000000 }) },
      }),
    });
    await expect(compute(actor, command)).resolves.toMatchObject({
      status: 'UNAVAILABLE', reason: 'NON_POSITIVE_CEILING',
    });
    expect(save).not.toHaveBeenCalled();
  });

  test('does not accept a customer supplied resale estimate or margin values', async () => {
    const { compute, save } = makeUseCase();
    const invalid = { ...command, resalePriceVnd: 999999999, targetProfitVnd: 1, riskReserveVnd: 0 };
    const result = await compute(actor, invalid);
    expect(result.proposal.ceilingVnd).toBe(680000000);
    expect(save.mock.calls[0][0].input).not.toHaveProperty('resalePriceVnd');
  });
});

describe('Customer CPO purchase proposal repository', () => {
  function createMemoryCollection() {
    const records = new Map();
    return {
      records,
      async findOneAndUpdate(filter, update) {
        const record = records.get(filter._id) ?? update.$setOnInsert;
        records.set(filter._id, structuredClone(record));
        return structuredClone(record);
      },
      async findOne(filter) { return structuredClone(records.get(filter._id) ?? null); },
    };
  }

  test('returns the original immutable snapshot for the same staff request and input', async () => {
    const collection = createMemoryCollection();
    const repository = createPurchaseProposalRepository({ proposals: collection });
    const args = {
      actorId: actor.id, requestId: command.requestId, input: { vehicle: command.vehicle },
      snapshot: { createdAt: new Date(asOf), proposal: { ceilingVnd: 1 } },
    };
    const first = await repository.createIfAbsent(args);
    const retry = await repository.createIfAbsent({ ...args, snapshot: { createdAt: new Date(asOf + 1000), proposal: { ceilingVnd: 2 } } });
    expect(retry).toEqual(first);
    expect(collection.records.size).toBe(1);
    expect(retry).not.toHaveProperty('inputHash');
  });

  test('rejects a reused request ID with a different input', async () => {
    const repository = createPurchaseProposalRepository({ proposals: createMemoryCollection() });
    const args = {
      actorId: actor.id, requestId: command.requestId, input: { vehicle: command.vehicle },
      snapshot: { proposal: { ceilingVnd: 1 } },
    };
    await repository.createIfAbsent(args);
    await expect(repository.createIfAbsent({ ...args, input: { vehicle: { ...command.vehicle, year: 2022 } } }))
      .rejects.toMatchObject({ code: 'PURCHASE_PROPOSAL_REFERENCE_CONFLICT', statusCode: 409 });
  });

  test('requires a native collection adapter', () => {
    expect(() => createPurchaseProposalRepository({ proposals: {} })).toThrow(TypeError);
  });
});

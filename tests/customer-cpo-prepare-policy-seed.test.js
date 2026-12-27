import { describe, expect, jest, test } from '@jest/globals';
import { createPreparePolicySeed } from '../src/helpers/customer_cpo/usecases/preparePolicySeed.js';

const bundle = {
  version: 'sample-v1',
  entries: [
    { id: 'depreciation-0-2', value: { minAge: 0, maxAge: 2, cumulativeRate: 0.15 } },
    { id: 'depreciation-3-5', value: { minAge: 3, maxAge: 5, cumulativeRate: 0.30 } },
  ],
};

function fixture(initialEntries = []) {
  const records = new Map(initialEntries.map(entry => [entry.id, structuredClone(entry.value)]));
  const validateBundle = jest.fn(async ({ version, entries }) => version === bundle.version && entries.every(
    ({ value }) => Number.isFinite(value.cumulativeRate) && value.cumulativeRate >= 0 && value.cumulativeRate <= 1,
  ));
  const policies = { findExistingIds: jest.fn(async ids => ids.filter(id => records.has(id))) };
  const prepare = createPreparePolicySeed({ validateBundle, policies });
  return { prepare, validateBundle, policies, records };
}

describe('Customer CPO policy seed preparation', () => {
  test('validates the whole versioned bundle before reading existing IDs and plans only missing entries', async () => {
    const { prepare, policies, validateBundle, records } = fixture([
      { id: bundle.entries[0].id, value: { cumulativeRate: 0.22 } },
    ]);
    await expect(prepare(bundle)).resolves.toEqual({ version: bundle.version, missingEntries: [bundle.entries[1]] });
    expect(validateBundle).toHaveBeenCalledWith(bundle);
    expect(policies.findExistingIds).toHaveBeenCalledWith(bundle.entries.map(({ id }) => id));
    expect(validateBundle.mock.invocationCallOrder[0]).toBeLessThan(policies.findExistingIds.mock.invocationCallOrder[0]);
    expect(records.get(bundle.entries[0].id)).toEqual({ cumulativeRate: 0.22 });
    expect(records.size).toBe(1);
  });

  test('preserves the showroom edit and plans no insert on replay', async () => {
    const { prepare, records } = fixture();
    const firstPlan = await prepare(bundle);
    expect(firstPlan.missingEntries).toEqual(bundle.entries);
    for (const { id, value } of firstPlan.missingEntries) records.set(id, structuredClone(value));
    records.get(bundle.entries[0].id).cumulativeRate = 0.24;

    await expect(prepare(bundle)).resolves.toEqual({ version: bundle.version, missingEntries: [] });
    expect(records.size).toBe(2);
    expect(records.get(bundle.entries[0].id).cumulativeRate).toBe(0.24);
  });

  test.each([
    null,
    { ...bundle, version: ' ' },
    { ...bundle, entries: {} },
    { ...bundle, entries: [undefined] },
    { ...bundle, entries: [{ id: ' ', value: {} }] },
    { ...bundle, entries: [{ id: 'a', value: [] }] },
    { ...bundle, entries: [{ id: 'a', value: { invalid() {} } }] },
  ])('rejects malformed seed structures without reading existing data', async invalidBundle => {
    const { prepare, validateBundle, policies } = fixture();
    await expect(prepare(invalidBundle)).rejects.toMatchObject({ code: 'INVALID_POLICY_SEED', statusCode: 422 });
    expect(validateBundle).not.toHaveBeenCalled();
    expect(policies.findExistingIds).not.toHaveBeenCalled();
  });

  test('rejects duplicate IDs before validation or reads', async () => {
    const { prepare, validateBundle, policies } = fixture();
    const entries = [bundle.entries[0], { ...bundle.entries[1], id: bundle.entries[0].id }];
    await expect(prepare({ ...bundle, entries })).rejects.toMatchObject({ code: 'INVALID_POLICY_SEED', statusCode: 422 });
    expect(validateBundle).not.toHaveBeenCalled();
    expect(policies.findExistingIds).not.toHaveBeenCalled();
  });

  test('rejects the entire bundle even when the invalid item is already stored', async () => {
    const { prepare, policies, records } = fixture(bundle.entries);
    const entries = [bundle.entries[0], { ...bundle.entries[1], value: { cumulativeRate: 1.5 } }];
    await expect(prepare({ ...bundle, entries })).rejects.toMatchObject({ code: 'INVALID_POLICY_SEED', statusCode: 422 });
    expect(policies.findExistingIds).not.toHaveBeenCalled();
    expect(records.size).toBe(2);
    expect(records.get(bundle.entries[1].id)).toEqual(bundle.entries[1].value);
  });

  test('rejects a version the validator does not approve', async () => {
    const { prepare, policies } = fixture();
    await expect(prepare({ ...bundle, version: 'unapproved-v2' }))
      .rejects.toMatchObject({ code: 'INVALID_POLICY_SEED', statusCode: 422 });
    expect(policies.findExistingIds).not.toHaveBeenCalled();
  });

  test('returns a validated empty plan without querying existing IDs', async () => {
    const { prepare, validateBundle, policies } = fixture();
    const empty = { version: bundle.version, entries: [] };
    await expect(prepare(empty)).resolves.toEqual({ version: bundle.version, missingEntries: [] });
    expect(validateBundle).toHaveBeenCalledWith(empty);
    expect(policies.findExistingIds).not.toHaveBeenCalled();
  });

  test('keeps a snapshot when the input changes during asynchronous validation', async () => {
    const { prepare, validateBundle } = fixture();
    let finishValidation;
    validateBundle.mockImplementationOnce(() => new Promise(resolve => { finishValidation = resolve; }));
    const original = structuredClone(bundle);
    const pending = prepare(original);
    original.entries[0].id = 'changed-id';
    original.entries[0].value.cumulativeRate = 1.5;
    finishValidation(true);
    await expect(pending).resolves.toEqual({ version: bundle.version, missingEntries: bundle.entries });
  });

  test('returns a safe error when validation or inventory lookup fails', async () => {
    const { prepare, validateBundle, policies } = fixture();
    validateBundle.mockRejectedValueOnce(new Error('internal validator error'));
    await expect(prepare(bundle)).rejects.toMatchObject({
      code: 'POLICY_SEED_UNAVAILABLE', statusCode: 503, message: 'Chưa thể chuẩn bị bộ cấu hình mẫu.',
    });
    expect(policies.findExistingIds).not.toHaveBeenCalled();
    policies.findExistingIds.mockRejectedValueOnce(new Error('internal storage error'));
    await expect(prepare(bundle)).rejects.toMatchObject({
      code: 'POLICY_SEED_UNAVAILABLE', statusCode: 503, message: 'Chưa thể chuẩn bị bộ cấu hình mẫu.',
    });
  });

  test.each([null, [''], new Array(1)])('does not return an insert plan for a malformed ID lookup', async result => {
    const { prepare, policies } = fixture();
    policies.findExistingIds.mockResolvedValue(result);
    await expect(prepare(bundle)).rejects.toMatchObject({ code: 'POLICY_SEED_UNAVAILABLE', statusCode: 503 });
  });
});

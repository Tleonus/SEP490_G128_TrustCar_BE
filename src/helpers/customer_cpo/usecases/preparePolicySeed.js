const isId = value => typeof value === 'string' && value.length > 0 && value === value.trim();
const isRecord = value => Object.prototype.toString.call(value) === '[object Object]';

const seedError = (code, statusCode, message) => Object.assign(new Error(message), { code, statusCode });
const invalid = () => seedError('INVALID_POLICY_SEED', 422, 'Bộ cấu hình mẫu không hợp lệ.');
const unavailable = () => seedError('POLICY_SEED_UNAVAILABLE', 503, 'Chưa thể chuẩn bị bộ cấu hình mẫu.');

function copyBundle(bundle) {
  if (!isRecord(bundle) || !isId(bundle.version) || !Array.isArray(bundle.entries)) throw invalid();
  const ids = new Set();
  for (const entry of bundle.entries) {
    if (!isRecord(entry) || !isId(entry.id) || ids.has(entry.id) || !isRecord(entry.value)) throw invalid();
    ids.add(entry.id);
  }
  try {
    return structuredClone(bundle);
  } catch {
    throw invalid();
  }
}

/**
 * validateBundle checks the approved version, payloads and cross-entry rules
 * for the whole bundle. policies.findExistingIds reads stable IDs in the same
 * storage scope the runner will use. The runner must still insert conditionally
 * by ID because an entry may be created after this read.
 *
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-018
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-019
 */
export function createPreparePolicySeed({ validateBundle, policies }) {
  return async function preparePolicySeed(bundle) {
    const snapshot = copyBundle(bundle);
    let valid;
    try {
      valid = await validateBundle(structuredClone(snapshot));
    } catch {
      throw unavailable();
    }
    if (valid !== true) throw invalid();

    const { version, entries } = snapshot;
    if (entries.length === 0) return { version, missingEntries: [] };

    let existingIds;
    try {
      existingIds = await policies.findExistingIds(entries.map(({ id }) => id));
    } catch {
      throw unavailable();
    }
    if (!Array.isArray(existingIds) || !Array.from(existingIds).every(isId)) throw unavailable();

    const existing = new Set(existingIds);
    return { version, missingEntries: entries.filter(({ id }) => !existing.has(id)) };
  };
}

/**
 * @file helpers/sell_requests/domain/contract.js
 * @description Terms, versions and signing of a consignment contract. A version never changes
 * once sent to the Manager; a correction is a new version. National id numbers and home addresses
 * are written by hand on the printed copy and are never accepted here.
 */

import { isValidVietnamesePhone, normalizePhone } from '../../../utils/validators.js';
import { sellRequestError } from './status.js';
import { latestOffer } from './offer.js';
import { brokenRules, isMarketPrice, isModelYear, isOwnerName, MAX_MILEAGE, vehicleIdRules } from './fieldRules.js';
import { isPrice } from './quote.js';
import { dateKey, isRealDay } from './visitTime.js';

export const MAX_CONTRACT_VERSIONS = 20;
export const MAX_CONTRACT_PAGES = 10;
export const SHOWROOM_ADVANCE = Object.freeze({ minVnd: 5000000, maxVnd: 10000000 });
export const ContractLocation = Object.freeze({ SHOWROOM: 'AT_SHOWROOM', CUSTOMER: 'WITH_CUSTOMER' });
export const ContractVersionStatus = Object.freeze({
  PENDING: 'PENDING', APPROVED: 'APPROVED', REJECTED: 'REJECTED', REOPENED: 'REOPENED',
});

const plain = value => value.trim().replace(/\s+/g, ' ');
export const upper = value => plain(value).toUpperCase();

export const text = (max, clean = plain, valid = () => true) => value => {
  if (typeof value !== 'string') return undefined;
  const result = clean(value);
  if (result === '') return null;
  return result.length <= max && valid(result) ? result : undefined;
};
export const whole = (min, max) => value => (Number.isSafeInteger(value) && value >= min && value <= max ? value : undefined);
const price = value => (isPrice(value) ? value : undefined);

/** Each reader returns the stored value, null when empty, or undefined when it is not acceptable. */
const readers = Object.freeze({
  ownerName: text(100),
  ownerPhone: text(20, normalizePhone, isValidVietnamesePhone),
  make: text(100), model: text(100), variant: text(100),
  year: whole(1900, 2100), color: text(50), mileage: whole(0, MAX_MILEAGE),
  plate: text(15, upper), vin: text(30, upper), engineNumber: text(30, upper),
  location: value => (Object.values(ContractLocation).includes(value) ? value : undefined),
  minPriceVnd: price, feeVnd: price, payableVnd: price, durationDays: whole(1, 365),
  extraTerms: text(2000, value => value.trim()),
});
const optionalFields = new Set(['variant', 'extraTerms']);
export const CONTRACT_FIELDS = Object.freeze(Object.keys(readers));

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-076 */
function moneyErrors({ location, minPriceVnd, feeVnd, payableVnd }) {
  const wrong = [];
  if (feeVnd !== null && minPriceVnd !== null && feeVnd >= minPriceVnd) wrong.push('feeVnd');
  if (payableVnd === null || feeVnd === null || location === null) return wrong;
  const valid = location === ContractLocation.CUSTOMER ? payableVnd === feeVnd
    : payableVnd >= SHOWROOM_ADVANCE.minVnd && payableVnd <= SHOWROOM_ADVANCE.maxVnd && payableVnd <= feeVnd;
  return valid ? wrong : [...wrong, 'payableVnd'];
}

/**
 * Reads every known field; `wrong` names the unknown, unusable and, when `complete`, missing ones.
 * @returns {{ values: object, wrong: string[] }}
 */
export function readFields(input, fieldReaders, { complete, optional }) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw sellRequestError('VALIDATION_ERROR');
  const wrong = Object.keys(input).filter(field => !Object.hasOwn(fieldReaders, field));
  const values = {};
  for (const [field, readValue] of Object.entries(fieldReaders)) {
    const given = input[field] ?? null;
    const value = given === null ? null : readValue(given);
    if (value === undefined || (complete && value === null && !optional.has(field))) wrong.push(field);
    values[field] = value ?? null;
  }
  return { values, wrong };
}

/** What the Manager gets must also look right; a draft keeps whatever is half typed. */
const wrongShapes = (terms, now) => brokenRules(terms, {
  ownerName: isOwnerName, year: year => isModelYear(year, now), minPriceVnd: isMarketPrice, ...vehicleIdRules,
});

/**
 * A draft may miss anything but may not hold unusable values; `complete` is what the Manager gets.
 * The error lists every field to correct.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-074
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-076
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-083
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-146
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-152
 */
export function normalizeTerms(input, { complete = false, now } = {}) {
  const { values: terms, wrong } = readFields(input, readers, { complete, optional: optionalFields });
  if (complete) {
    const found = new Set([...moneyErrors(terms), ...wrongShapes(terms, now)]);
    wrong.push(...[...found].filter(field => !wrong.includes(field)));
  }
  if (wrong.length > 0) throw sellRequestError('VALIDATION_ERROR', wrong);
  return terms;
}

/**
 * What the request already knows. The mileage read at the showroom wins over the customer's.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-074
 */
export function initialTerms(record, customerName) {
  const { make, model, variant, year, mileage } = record.assessmentSnapshot.submission.answers;
  const known = {
    ownerName: customerName, ownerPhone: record.input.contactPhone, make, model, variant, year,
    mileage: latestOffer(record)?.mileage ?? mileage, durationDays: 90,
  };
  const usable = Object.entries(known).map(([field, value]) => [field, value == null ? null : readers[field](value) ?? null]);
  return normalizeTerms(Object.fromEntries(usable));
}

export const latestContract = record => record.contract?.versions.at(-1) ?? null;

export const approvedContract = record => {
  const latest = latestContract(record);
  return latest?.status === ContractVersionStatus.APPROVED ? latest : null;
};

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-075 */
export function buildContractVersion(record, terms, { showroom, submittedBy, submittedAt }) {
  const version = (latestContract(record)?.version ?? 0) + 1;
  if (version > MAX_CONTRACT_VERSIONS) throw sellRequestError('VALIDATION_ERROR');
  return {
    version, terms, showroom, submittedBy, submittedAt, status: ContractVersionStatus.PENDING,
    decidedBy: null, decidedAt: null, reason: null,
  };
}

/** The contract with a decision on its newest version; earlier versions stay as they were. */
export function decideContract(contract, change) {
  return { ...contract, versions: contract.versions.with(-1, { ...contract.versions.at(-1), ...change }) };
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-080 */
export function requireOtherContractApprover(record, actorId) {
  if (latestContract(record).submittedBy.id === actorId) throw sellRequestError('SELF_APPROVAL_NOT_ALLOWED');
}

/** Refuses before the file is stored. */
export function requirePageRoom({ pages }) {
  if (pages.length >= MAX_CONTRACT_PAGES) throw sellRequestError('VALIDATION_ERROR');
}

/**
 * A real calendar day in Vietnam, from `from` to today.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-151
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-153
 */
export function requirePastDay(value, { from, now, field }) {
  if (!isRealDay(value) || value < from || value > dateKey(now)) throw sellRequestError('VALIDATION_ERROR', [field]);
  return value;
}

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-084
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-085
 */
export function buildSignature(record, { contractVersion, signedOn }, { by, at, now }) {
  const approved = approvedContract(record);
  if (approved?.version !== contractVersion) throw sellRequestError('SELL_REQUEST_STATE_CONFLICT');
  if (record.contract.pages.length === 0) throw sellRequestError('CONTRACT_PAGES_REQUIRED');
  requirePastDay(signedOn, { from: dateKey(Date.parse(approved.decidedAt)), now, field: 'signedOn' });
  return { version: contractVersion, signedOn, by, at };
}

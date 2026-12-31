/**
 * @file helpers/sell_requests/domain/handover.js
 * @description The record signed when the showroom takes a consigned car: what it holds, which
 * photos it needs, and how it compares with the signed contract. A sent version never changes; a
 * correction is a new version.
 */

import { approvedContract, ContractLocation, ContractVersionStatus, readFields, text, upper, whole } from './contract.js';
import { brokenRules, MAX_MILEAGE, plainId, vehicleIdRules } from './fieldRules.js';
import { SellRequestStatus, sellRequestError } from './status.js';
import { visitDayRange } from './visitTime.js';

export const MAX_HANDOVER_VERSIONS = 20;
export const MAX_HANDOVER_PAGES = 5;
export const HandoverFuel = Object.freeze({
  EMPTY: 'EMPTY', QUARTER: 'QUARTER', HALF: 'HALF', THREE_QUARTERS: 'THREE_QUARTERS', FULL: 'FULL',
});
export const HandoverPaper = Object.freeze({ ORIGINAL: 'ORIGINAL', COPY: 'COPY', NONE: 'NONE' });
/** Reported next to missing photos when no signed page was uploaded. */
export const SIGNED_PAGES = 'SIGNED_PAGES';

const maxPhotos = Object.freeze({ FRONT: 3, REAR: 3, LEFT: 3, RIGHT: 3, ODOMETER: 3, KEYS: 3, DAMAGE: 10 });
const requiredPhotos = Object.keys(maxPhotos).filter(item => item !== 'DAMAGE');

const oneOf = values => value => (Object.hasOwn(values, value) ? value : undefined);
const longText = text(1000, value => value.trim());
const readers = Object.freeze({
  receivedAt: value => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : undefined),
  plate: text(15, upper), vin: text(30, upper), engineNumber: text(30, upper), mileage: whole(0, MAX_MILEAGE),
  keyCount: whole(1, 5), fuel: oneOf(HandoverFuel),
  registrationPaper: oneOf(HandoverPaper), inspectionPaper: oneOf(HandoverPaper), insurancePaper: oneOf(HandoverPaper),
  condition: longText, accessories: longText,
});
const optional = new Set(['accessories']);

/** What a delivery person reads off the car is never filled in for them. */
export const emptyHandover = handler => ({
  handler, draft: Object.fromEntries(Object.keys(readers).map(field => [field, null])), photos: [], pages: [], versions: [],
});

/**
 * A contract signed before these rules may name an odd number; the car then carries that number.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-146
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-147
 */
function wrongVehicleIds(record, values) {
  const { terms } = approvedContract(record);
  return brokenRules(values, vehicleIdRules).filter(field => plainId(values[field]) !== plainId(terms[field]));
}

/**
 * A draft may miss anything but may not hold unusable values. The car cannot arrive before the
 * contract was signed or in the future.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-101
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-106
 */
export function normalizeHandover(record, input, { now, complete = false }) {
  const { values, wrong } = readFields(input, readers, { complete, optional });
  if (complete) wrong.push(...wrongVehicleIds(record, values));
  if (values.receivedAt) {
    const time = Date.parse(values.receivedAt);
    if (time < Date.parse(visitDayRange(record.contract.signature.signedOn).from) || time > now) wrong.push('receivedAt');
  }
  if (wrong.length > 0) throw sellRequestError('VALIDATION_ERROR', wrong);
  return values;
}

/** The scans show the old words once anything on the printed record changes. */
export const sameContent = (left, right) => Object.keys(readers).every(field => left[field] === right[field]);

/**
 * Both refuse before the file is stored.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-101
 */
export function requireHandoverPhotoRoom({ photos }, itemId) {
  if (!Object.hasOwn(maxPhotos, itemId) || photos.filter(photo => photo.itemId === itemId).length >= maxPhotos[itemId]) {
    throw sellRequestError('VALIDATION_ERROR', ['itemId']);
  }
}

export function requireHandoverPageRoom({ pages }) {
  if (pages.length >= MAX_HANDOVER_PAGES) throw sellRequestError('VALIDATION_ERROR');
}

export const latestHandover = record => record.handover?.versions.at(-1) ?? null;

export const approvedHandover = record => {
  const latest = latestHandover(record);
  return latest?.status === ContractVersionStatus.APPROVED ? latest : null;
};

export function nextHandoverVersion(record) {
  const version = (latestHandover(record)?.version ?? 0) + 1;
  if (version > MAX_HANDOVER_VERSIONS) throw sellRequestError('VALIDATION_ERROR');
  return version;
}

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-105
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-106
 */
export function buildHandoverVersion(record, { submittedBy, submittedAt, now }) {
  const { draft, photos, pages } = record.handover;
  const content = normalizeHandover(record, draft, { now, complete: true });
  const missing = requiredPhotos.filter(item => !photos.some(({ itemId }) => itemId === item));
  if (pages.length === 0) missing.push(SIGNED_PAGES);
  if (missing.length > 0) throw sellRequestError('HANDOVER_PHOTOS_REQUIRED', missing);
  return {
    version: nextHandoverVersion(record), content, photos, pages, submittedBy, submittedAt,
    status: ContractVersionStatus.PENDING, decidedBy: null, decidedAt: null, reason: null,
  };
}

/** The handover with a decision on its newest version. */
export function decideHandover(handover, change) {
  return { ...handover, versions: handover.versions.with(-1, { ...handover.versions.at(-1), ...change }) };
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-113 */
export function requireOtherHandoverApprover(record, actorId) {
  if (latestHandover(record).submittedBy.id === actorId) throw sellRequestError('SELF_APPROVAL_NOT_ALLOWED');
}

function compareField(field, contract, handover) {
  if (handover === null) return 'MISSING';
  if (field === 'mileage') return handover < contract ? 'LOWER' : 'MATCH';
  return plainId(contract) === plainId(handover) ? 'MATCH' : 'MISMATCH';
}

/**
 * What was read off the car against the signed contract.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-108
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-111
 */
export function compareHandover(record, content) {
  const { terms } = approvedContract(record);
  return ['plate', 'vin', 'engineNumber', 'mileage'].map(field => ({
    field, contract: terms[field], handover: content[field], result: compareField(field, terms[field], content[field]),
  }));
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-110 */
export function requireMatchingHandover(record) {
  const wrong = compareHandover(record, latestHandover(record).content).filter(({ result }) => result === 'MISMATCH');
  if (wrong.length > 0) throw sellRequestError('HANDOVER_MISMATCH', wrong.map(({ field }) => field));
}

export const DELIVERY_STATUSES = Object.freeze([
  SellRequestStatus.AWAITING_HANDOVER, SellRequestStatus.HANDOVER_REVIEW, SellRequestStatus.CONSIGNMENT_ACTIVE,
]);

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-114 */
export const isDeliveryRequest = record => (
  DELIVERY_STATUSES.includes(record.status) && approvedContract(record)?.terms.location === ContractLocation.SHOWROOM
);

/**
 * @file helpers/sell_requests/handoverViews.js
 * @description What each side may see of the handover record. Every returned property is listed,
 * so storage paths, prices and new fields stay private.
 */

import { approvedContract } from './domain/contract.js';
import { approvedHandover, compareHandover, latestHandover, nextHandoverVersion, normalizeHandover } from './domain/handover.js';
import { SellRequestStatus } from './domain/status.js';

export const handoverHandlerOf = ({ handover }) => handover?.handler ?? null;

const photosOf = photos => photos.map(({ id, itemId }) => ({ id, itemId }));
const pagesOf = pages => pages.map(({ id }) => ({ id }));

/** What the record is about: the version that was sent, or the draft while it is being written. */
const currentContent = record => (
  record.status === SellRequestStatus.AWAITING_HANDOVER ? record.handover.draft : latestHandover(record)?.content ?? record.handover.draft
);

/**
 * For the receiver, the Manager and the person who handles the contract.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-108
 */
export function staffHandover(record) {
  if (!record.handover) return null;
  const { draft, photos, pages, versions } = record.handover;
  return {
    draft, photos: photosOf(photos), pages: pagesOf(pages),
    versions: versions.map(item => ({
      version: item.version, content: item.content, photos: photosOf(item.photos), pages: pagesOf(item.pages),
      submittedBy: item.submittedBy, submittedAt: item.submittedAt, status: item.status,
      decidedBy: item.decidedBy, decidedAt: item.decidedAt, reason: item.reason,
    })),
    comparison: compareHandover(record, currentContent(record)),
  };
}

/**
 * The record and the photos of the car, only once a Manager approved them.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-119
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-120
 */
export function customerHandover(record) {
  const approved = approvedHandover(record);
  return approved && { ...approved.content, photos: photosOf(approved.photos) };
}

const carOf = ({ make, model, variant, year, color }) => ({ make, model, variant, year, color });

/**
 * Data of the printed record: the draft with the number it will be sent under, or the sent version.
 * The showroom is the one named on the signed contract, so both papers agree.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-103
 */
export function printableHandover(record, now) {
  const contract = approvedContract(record);
  const { terms, showroom } = contract;
  const drafting = record.status === SellRequestStatus.AWAITING_HANDOVER;
  const { version, content } = drafting
    ? { version: nextHandoverVersion(record), content: normalizeHandover(record, record.handover.draft, { now, complete: true }) }
    : latestHandover(record);
  return {
    code: record.code, version, contractVersion: contract.version, content, car: carOf(terms),
    owner: { name: terms.ownerName, phone: terms.ownerPhone }, showroom,
  };
}

/**
 * All a delivery person gets: the car and its owner as the contract names them, and the record.
 * Listed on its own instead of cutting down the full view, so nothing about money can slip in.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-115
 */
export function deliverySummary(record) {
  const { id, code, status, version, updatedAt } = record;
  const { ownerName, make, model, variant, year, mileage } = approvedContract(record).terms;
  return {
    id, code, status, version, updatedAt, customerName: ownerName, vehicle: { make, model, variant, year, mileage },
    handoverHandler: handoverHandlerOf(record),
  };
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-115 */
export function deliveryDetail(record) {
  const { terms } = approvedContract(record);
  const { color, plate, vin, engineNumber } = terms;
  const summary = deliverySummary(record);
  return {
    ...summary, vehicle: { ...summary.vehicle, color, plate, vin, engineNumber }, contactPhone: terms.ownerPhone,
    signedOn: record.contract.signature.signedOn, handover: staffHandover(record),
  };
}

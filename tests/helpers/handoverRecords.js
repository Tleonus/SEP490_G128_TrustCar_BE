import { signedRecord } from './contractRecords.js';

export const receiver = { id: 'delivery-1', name: 'Giao nhận' };
/** Invented values only; they match `contractTerms`. */
export const handoverContent = {
  receivedAt: '2026-12-30T03:30:00.000Z', plate: '30A-000.01', vin: 'TESTVN00000000001', engineNumber: 'TESTENGINE01', mileage: 42010,
  keyCount: 2, fuel: 'HALF', registrationPaper: 'ORIGINAL', inspectionPaper: 'COPY', insurancePaper: 'NONE',
  condition: 'Xước nhẹ cản sau', accessories: null,
};
export const requiredItems = ['FRONT', 'REAR', 'LEFT', 'RIGHT', 'ODOMETER', 'KEYS'];
export const handoverPhotos = requiredItems.map(itemId => ({ id: `photo-${itemId}`, itemId, publicId: `private/photo-${itemId}`, format: 'jpeg' }));
export const handoverPage = { id: 'hpage-1', publicId: 'private/hpage-1', format: 'jpeg' };

const payment = { id: 'pay-1', amountVnd: 7000000, method: 'CASH', receivedOn: '2026-12-30', reference: null,
  recordedBy: { id: 'sales-1', name: 'Bán hàng' }, recordedAt: '2026-12-30T03:10:00.000Z', voidedBy: null, voidedAt: null, voidReason: null };

export const awaitingRecord = (overrides = {}) => signedRecord({}, { status: 'AWAITING_HANDOVER', payments: [payment], ...overrides });

/** Claimed, filled in, photographed and signed: ready to send. */
export const readyRecord = ({ content = {}, ...handover } = {}, overrides = {}) => awaitingRecord({
  handover: { handler: receiver, draft: { ...handoverContent, ...content }, photos: handoverPhotos, pages: [handoverPage], versions: [], ...handover },
  ...overrides,
});

export const reviewRecord = (content = {}, version = {}) => {
  const record = readyRecord({ content, pages: [] }, { status: 'HANDOVER_REVIEW' });
  record.handover.versions = [{
    version: 1, content: record.handover.draft, photos: handoverPhotos, pages: [handoverPage], submittedBy: receiver,
    submittedAt: '2026-12-30T03:45:00.000Z', status: 'PENDING', decidedBy: null, decidedAt: null, reason: null, ...version,
  }];
  return record;
};

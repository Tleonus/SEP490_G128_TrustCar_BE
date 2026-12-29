import { describe, expect, test } from '@jest/globals';
import {
  buildHandoverVersion, compareHandover, emptyHandover, isDeliveryRequest, normalizeHandover, requireHandoverPageRoom,
  requireHandoverPhotoRoom, requireMatchingHandover, requireOtherHandoverApprover, sameContent,
} from '../src/helpers/sell_requests/domain/handover.js';
import { statusAfterPayment } from '../src/helpers/sell_requests/domain/payment.js';
import { signedRecord } from './helpers/contractRecords.js';
import { awaitingRecord, handoverContent, readyRecord, receiver, reviewRecord } from './helpers/handoverRecords.js';

const now = Date.parse('2026-12-30T04:00:00.000Z');
const record = awaitingRecord();
const errorOf = action => { try { action(); } catch (error) { return { code: error.code, errors: error.errors }; } return null; };
const invalid = (...errors) => ({ code: 'VALIDATION_ERROR', errors });
const send = value => buildHandoverVersion(value, { submittedBy: receiver, submittedAt: 'now', now });

describe('content of a handover record', () => {
  test('a new draft is empty, so the car has to be read', () => {
    const { draft } = emptyHandover(receiver);
    expect(Object.keys(draft)).toEqual(Object.keys(handoverContent));
    expect(Object.values(draft).every(value => value === null)).toBe(true);
    expect(normalizeHandover(record, draft, { now })).toEqual(draft);
  });

  test('is cleaned, and accessories may stay empty', () => {
    expect(normalizeHandover(record, { ...handoverContent, plate: ' 30a-000.01 ', accessories: '  ' }, { now, complete: true })).toEqual(handoverContent);
  });

  test.each([
    ['plate', 'x'.repeat(16)], ['mileage', -1], ['mileage', 2000001], ['mileage', 1.5], ['keyCount', 0], ['keyCount', 6], ['fuel', 'toString'],
    ['fuel', 'LOTS'], ['registrationPaper', 'LOST'], ['condition', 'x'.repeat(1001)], ['receivedAt', 'today'],
    ['receivedAt', '2026-12-29T16:59:59.999Z'], ['receivedAt', '2026-12-30T04:00:00.001Z'], ['price', 1],
  ])('%s = %j is refused even in a draft', (field, value) => {
    expect(errorOf(() => normalizeHandover(record, { [field]: value }, { now }))).toEqual(invalid(field));
  });

  test('may start at midnight of the signing day in Vietnam', () => {
    expect(normalizeHandover(record, { receivedAt: '2026-12-29T17:00:00.000Z' }, { now }).receivedAt).toBe('2026-12-29T17:00:00.000Z');
  });

  test('knows whether the printed words changed', () => {
    expect(sameContent(handoverContent, { ...handoverContent })).toBe(true);
    expect(sameContent(handoverContent, { ...handoverContent, mileage: 1 })).toBe(false);
  });
});

describe('photos and pages', () => {
  const photos = (itemId, count) => ({ photos: Array.from({ length: count }, () => ({ itemId })) });

  test('three per item, ten for damage, five pages', () => {
    expect(errorOf(() => requireHandoverPhotoRoom(photos('FRONT', 2), 'FRONT'))).toBeNull();
    expect(errorOf(() => requireHandoverPhotoRoom(photos('FRONT', 3), 'FRONT'))).toEqual(invalid('itemId'));
    expect(errorOf(() => requireHandoverPhotoRoom(photos('DAMAGE', 9), 'DAMAGE'))).toBeNull();
    expect(errorOf(() => requireHandoverPhotoRoom(photos('DAMAGE', 10), 'DAMAGE'))).toEqual(invalid('itemId'));
    expect(errorOf(() => requireHandoverPhotoRoom(photos('FRONT', 0), 'constructor'))).toEqual(invalid('itemId'));
    expect(errorOf(() => requireHandoverPageRoom({ pages: Array(4) }))).toBeNull();
    expect(errorOf(() => requireHandoverPageRoom({ pages: Array(5) })).code).toBe('VALIDATION_ERROR');
  });

  test('sending names what is missing, content first', () => {
    expect(errorOf(() => send(readyRecord({ content: { keyCount: null, condition: null }, photos: [] })))).toEqual(invalid('keyCount', 'condition'));
    const withoutKeys = readyRecord({ pages: [] });
    withoutKeys.handover.photos = withoutKeys.handover.photos.filter(({ itemId }) => itemId !== 'KEYS');
    expect(errorOf(() => send(withoutKeys))).toEqual({ code: 'HANDOVER_PHOTOS_REQUIRED', errors: ['KEYS', 'SIGNED_PAGES'] });
  });

  test('a version is numbered and waits for a decision', () => {
    expect(send(readyRecord())).toMatchObject({ version: 1, status: 'PENDING', content: handoverContent, photos: expect.any(Array), pages: [{ id: 'hpage-1' }] });
    const twenty = readyRecord({ versions: Array.from({ length: 20 }, (_, index) => ({ version: index + 1, status: 'REJECTED' })) });
    expect(errorOf(() => send(twenty)).code).toBe('VALIDATION_ERROR');
  });
});

describe('against the signed contract', () => {
  const results = content => compareHandover(record, { ...handoverContent, ...content }).map(({ result }) => result);

  test('ignores case, spaces, dots and dashes, but not other characters', () => {
    expect(results({ plate: '30a 00001', vin: 'testvn-0000000.0001' })).toEqual(['MATCH', 'MATCH', 'MATCH', 'MATCH']);
    expect(results({ vin: 'TESTVN00000000002', engineNumber: null, mileage: 41999 })).toEqual(['MATCH', 'MISMATCH', 'MISSING', 'LOWER']);
  });

  test('a different number blocks, fewer kilometres do not', () => {
    expect(errorOf(() => requireMatchingHandover(reviewRecord({ vin: 'KHAC', plate: 'KHAC' })))).toEqual({ code: 'HANDOVER_MISMATCH', errors: ['plate', 'vin'] });
    expect(errorOf(() => requireMatchingHandover(reviewRecord({ mileage: 1 })))).toBeNull();
  });

  test('nobody approves what they sent', () => {
    expect(errorOf(() => requireOtherHandoverApprover(reviewRecord(), receiver.id)).code).toBe('SELF_APPROVAL_NOT_ALLOWED');
    expect(errorOf(() => requireOtherHandoverApprover(reviewRecord(), 'manager-1'))).toBeNull();
  });
});

test('paying again after an approved record skips a second one', () => {
  const paid = version => statusAfterPayment({ ...reviewRecord({}, version), status: 'CONTRACT_SIGNED' });
  expect(paid({ status: 'APPROVED' })).toBe('CONSIGNMENT_ACTIVE');
  expect(paid({ status: 'REJECTED' })).toBe('AWAITING_HANDOVER');
  expect(statusAfterPayment(signedRecord())).toBe('AWAITING_HANDOVER');
});

test('delivery staff see showroom cars from the handover on', () => {
  expect(isDeliveryRequest(record)).toBe(true);
  expect(isDeliveryRequest(reviewRecord())).toBe(true);
  expect(isDeliveryRequest(signedRecord({}, { status: 'CONSIGNMENT_ACTIVE' }))).toBe(true);
  expect(isDeliveryRequest(signedRecord({ location: 'WITH_CUSTOMER' }, { status: 'CONSIGNMENT_ACTIVE' }))).toBe(false);
  expect(isDeliveryRequest(signedRecord())).toBe(false);
});

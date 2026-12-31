import { describe, expect, test } from '@jest/globals';
import { buildInspectionItems, normalizeInspection, requirePhotoRoom } from '../src/helpers/sell_requests/domain/inspection.js';
import { buildOffer, requireLatestOffer, requireOtherApprover, requireRefusedPurchase } from '../src/helpers/sell_requests/domain/offer.js';
import { quotedRecord } from './helpers/fakeSellRequests.js';

const invalid = expect.objectContaining({ code: 'VALIDATION_ERROR', statusCode: 422 });
const template = { groups: [{ key: 'ENGINE', label: 'Động cơ', required: true }, { key: 'BRAKE', label: 'Phanh', required: true }] };
const items = [{ id: 'ENGINE', label: 'Động cơ' }, { id: 'BRAKE', label: 'Phanh' }];
const complete = {
  mileage: 42000, priceVnd: 500000000, note: ' Xe tốt ',
  items: [{ id: 'BRAKE', score: 4, note: 'Mòn má phanh' }, { id: 'ENGINE', score: 5 }],
};

describe('second appraisal', () => {
  test('uses the current form plus what the first appraisal left for a closer look', () => {
    const [quote] = quotedRecord().quotes;
    const record = { quotes: [{ ...quote, checklist: [
      { id: 'ENGINE', label: 'Tên cũ', result: 'NEEDS_VISIT' }, { id: 'staff-1', label: 'Lốp', result: 'NEEDS_VISIT' },
      { id: 'staff-2', label: 'Kính', result: 'PASS' },
      { id: 'photo_front', label: 'Đầu xe', score: 3, result: 'FAIL', note: 'Lệch màu' },
    ] }] };
    expect(buildInspectionItems(template, record)).toEqual([
      { id: 'ENGINE', label: 'Động cơ', firstResult: 'NEEDS_VISIT', firstScore: null, firstNote: null },
      { id: 'BRAKE', label: 'Phanh', firstResult: null, firstScore: null, firstNote: null },
      { id: 'staff-1', label: 'Lốp', firstResult: 'NEEDS_VISIT', firstScore: null, firstNote: null },
      { id: 'photo_front', label: 'Đầu xe', firstResult: 'FAIL', firstScore: 3, firstNote: 'Lệch màu' },
    ]);
  });

  test('a draft may be partial and keeps the order of the form', () => {
    expect(normalizeInspection(items, { items: [{ id: 'BRAKE', score: 1 }] })).toEqual({
      mileage: null, priceVnd: null, conclusion: null, note: null,
      items: [{ id: 'ENGINE', score: null, result: null, note: null }, { id: 'BRAKE', score: 1, result: 'FAIL', note: null }],
    });
  });

  test('a finished result allows failed items when they are explained', () => {
    expect(normalizeInspection(items, complete, { complete: true })).toMatchObject({
      mileage: 42000, priceVnd: 500000000, note: 'Xe tốt', items: [{ id: 'ENGINE', result: 'PASS' }, { id: 'BRAKE', note: 'Mòn má phanh' }],
    });
  });

  test.each([
    ['a missing score', { items: [complete.items[0]] }], ['an unexplained low score', { items: [{ id: 'BRAKE', score: 4 }, complete.items[1]] }],
    ['no mileage', { mileage: null }], ['no price', { priceVnd: null }], ['a zero price', { priceVnd: 0 }], ['a broken price', { priceVnd: 1.5 }],
  ])('an offer is refused with %s', (_name, change) => {
    expect(() => normalizeInspection(items, { ...complete, ...change }, { complete: true })).toThrow(invalid);
  });

  test.each([
    ['an unknown item', { items: [{ id: 'other', score: 8 }] }], ['a repeated item', { items: [complete.items[1], complete.items[1]] }],
    ['the first-round result', { items: [{ id: 'ENGINE', result: 'NEEDS_VISIT' }] }], ['a result chosen by hand', { items: [{ id: 'ENGINE', result: 'PASS' }] }], ['a score of 11', { items: [{ id: 'ENGINE', score: 11 }] }],
    ['a negative mileage', { mileage: -1 }],
    ['an unknown conclusion', { conclusion: 'MAYBE' }], ['no list', { items: null }], ['an empty item', { items: [null] }],
  ])('even a draft refuses %s', (_name, change) => {
    expect(() => normalizeInspection(items, { ...complete, ...change })).toThrow(invalid);
  });

  test('photos are limited to 3 per item and 60 per request', () => {
    const photo = itemId => ({ itemId });
    expect(() => requirePhotoRoom({ items, photos: [photo('ENGINE'), photo('ENGINE')] }, 'ENGINE')).not.toThrow();
    expect(() => requirePhotoRoom({ items, photos: Array(3).fill(photo('ENGINE')) }, 'ENGINE')).toThrow(invalid);
    expect(() => requirePhotoRoom({ items, photos: Array(60).fill(photo('x')) }, 'ENGINE')).toThrow(invalid);
    expect(() => requirePhotoRoom({ items, photos: [] }, 'other')).toThrow(invalid);
  });
});

describe('purchase offer', () => {
  const inspection = { items, photos: [{ id: 'p1', itemId: 'ENGINE' }] };
  const result = normalizeInspection(items, complete, { complete: true });
  const meta = { offeredBy: { id: 'i1', name: 'Một' }, offeredAt: '2026-12-29T03:00:00.000Z' };

  test('copies the result, labels and photos into a new version, up to 20', () => {
    expect(buildOffer({ inspection }, result, meta)).toMatchObject({
      version: 1, priceVnd: 500000000, averageScore: 4.5, photoIds: ['p1'], items: [{ id: 'ENGINE', label: 'Động cơ' }, {}], ...meta,
    });
    expect(buildOffer({ inspection, offers: [{ version: 1 }] }, result, meta).version).toBe(2);
    expect(() => buildOffer({ inspection, offers: [{ version: 20 }] }, result, meta)).toThrow(invalid);
  });

  test('only the latest version can be answered, and only someone else may approve it', () => {
    const record = { offers: [{ version: 1, offeredBy: { id: 'a' } }, { version: 2, offeredBy: { id: 'b' } }] };
    expect(() => requireLatestOffer(record, 2)).not.toThrow();
    expect(() => requireLatestOffer(record, 1)).toThrow(expect.objectContaining({ code: 'OFFER_VERSION_CHANGED', statusCode: 409 }));
    expect(() => requireOtherApprover(record, 'a')).not.toThrow();
    expect(() => requireOtherApprover({ ...record, decision: { recordedBy: { id: 'a' } } }, 'a')).toThrow();
    expect(() => requireOtherApprover(record, 'b')).toThrow(expect.objectContaining({ code: 'SELF_APPROVAL_NOT_ALLOWED', statusCode: 403 }));
  });

  test.each([[undefined, false], [{ status: 'PENDING' }, false], [{ status: 'REJECTED' }, true]])('purchase %j allows giving back: %s', (purchase, ok) => {
    const check = () => requireRefusedPurchase({ purchase });
    if (ok) expect(check).not.toThrow();
    else expect(check).toThrow(expect.objectContaining({ code: 'SELL_REQUEST_STATE_CONFLICT' }));
  });
});

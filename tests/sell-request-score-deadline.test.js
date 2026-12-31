import { describe, expect, jest, test } from '@jest/globals';
import { judge, scoreSummary } from '../src/helpers/sell_requests/domain/score.js';
import { findReviewDueAt, isOverdue, reviewDueAt } from '../src/helpers/sell_requests/domain/reviewDeadline.js';
import { draftFromQuote, nextReappraisal } from '../src/helpers/sell_requests/domain/reappraisal.js';
import { notificationsOf } from '../src/helpers/sell_requests/usecases/notificationActions.js';
import { photoReviewOf } from '../src/helpers/sell_requests/assessmentView.js';
import { customerDetail, staffDetail, staffSummary } from '../src/helpers/sell_requests/views.js';
import { getDefaultBaseSettings } from '../src/config/baseSettings.js';
import { quotedRecord } from './helpers/fakeSellRequests.js';

const invalid = expect.objectContaining({ code: 'VALIDATION_ERROR', statusCode: 422 });
const stored = change => ({ id: 'request-1', code: 'SR-1', version: 1, ...quotedRecord(change) });

describe('scores', () => {
  test('8, 7, 4 and one part to see on the car average 6.3 over three parts', () => {
    const items = [{ score: 8 }, { score: 7 }, { score: 4 }, { result: 'NEEDS_VISIT' }].map(item => judge(item, { allowVisit: true }));
    expect(items.map(({ result }) => result)).toEqual(['PASS', 'PASS', 'FAIL', 'NEEDS_VISIT']);
    expect(scoreSummary(items)).toEqual({ averageScore: 6.3, scoredCount: 3, needsVisitCount: 1 });
  });

  test('nothing scored gives no average, and a visit is only for the first appraisal', () => {
    expect(scoreSummary([{ score: null, result: 'NEEDS_VISIT' }])).toEqual({ averageScore: null, scoredCount: 0, needsVisitCount: 1 });
    expect(judge({ result: 'NEEDS_VISIT' })).toBeNull();
  });
});

describe('review deadline', () => {
  const { businessHours } = getDefaultBaseSettings(); // Monday to Saturday, 08:00 to 20:00
  const due = (sent, hours = businessHours) => reviewDueAt(Date.parse(sent), hours);
  const at = value => new Date(value).toISOString();

  test.each([
    ['a Monday', '2027-01-04T09:00:00+07:00', '2027-01-07T20:00:00+07:00'],
    ['late on a Monday', '2027-01-04T23:59:00+07:00', '2027-01-07T20:00:00+07:00'],
    ['a Friday, over the closed Sunday', '2027-01-08T09:00:00+07:00', '2027-01-12T20:00:00+07:00'],
  ])('counts three working days from %s', (_name, sent, expected) => {
    expect(due(sent)).toBe(at(expected));
  });

  test('skips holidays, and gives up when the showroom stays closed', async () => {
    expect(due('2027-01-04T09:00:00+07:00', { ...businessHours, holidays: ['2027-01-06'] })).toBe(at('2027-01-08T20:00:00+07:00'));
    expect(due('2027-01-04T09:00:00+07:00', { weeklySchedule: [] })).toBeNull();
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(await findReviewDueAt(Date.now(), async () => { throw new Error('down'); })).toBeNull();
    expect(await findReviewDueAt(Date.now(), undefined)).toBeNull();
    log.mockRestore();
  });

  test('only a waiting request can be late', () => {
    const reviewDueAt = '2027-01-07T13:00:00.000Z';
    const now = Date.parse(reviewDueAt);
    expect([
      isOverdue({ status: 'IN_REVIEW', reviewDueAt }, now), isOverdue({ status: 'IN_REVIEW', reviewDueAt }, now + 1),
      isOverdue({ status: 'SUBMITTED', reviewDueAt }, now + 1), isOverdue({ status: 'QUOTED', reviewDueAt }, now + 1), isOverdue({ status: 'SUBMITTED' }, now),
    ]).toEqual([false, true, true, false, false]);
    expect(staffSummary(stored({ status: 'IN_REVIEW', reviewDueAt }), null, now + 1)).toMatchObject({ overdue: true, reviewDueAt, reappraisalCount: 0 });
  });
});

describe('asking again', () => {
  const reason = 'Tôi vừa thay cản trước mới';

  test('needs a reason of 10 characters and stops after two', () => {
    const record = stored();
    expect(nextReappraisal(record, { reason, at: 'now' })).toEqual({
      number: 1, quoteVersion: 1, reason, at: 'now', desiredPriceVnd: 500000000, previousPriceVnd: 500000000,
    });
    expect(() => nextReappraisal(record, { reason: ' ' })).toThrow(expect.objectContaining({ code: 'REASON_REQUIRED' }));
    expect(() => nextReappraisal(record, { reason: 'ngắn quá' })).toThrow(invalid);
    expect(() => nextReappraisal(record, { reason, desiredPriceVnd: 1 })).toThrow(invalid);
    expect(() => nextReappraisal({ ...record, reappraisals: [{}, {}] }, { reason }))
      .toThrow(expect.objectContaining({ code: 'REAPPRAISAL_LIMIT_REACHED', statusCode: 409 }));
  });

  test('a result from before scores leaves its parts open, except those to see on the car', () => {
    const checklist = [{ id: 'a', label: 'A', result: 'PASS' }, { id: 'b', label: 'B', result: 'NEEDS_VISIT', note: 'Mờ' }, { id: 'c', label: 'C', result: 'FAIL', score: 3, note: 'Móp' }];
    expect(draftFromQuote({ checklist, note: 'x', range: { minVnd: 1, maxVnd: 2 } })).toEqual({
      note: 'x', priceVnd: null, checklist: [
        { id: 'a', label: 'A', score: null, result: null, note: null }, { id: 'b', label: 'B', score: null, result: 'NEEDS_VISIT', note: 'Mờ' },
        { id: 'c', label: 'C', score: 3, result: 'FAIL', note: 'Móp' },
      ],
    });
  });
});

test('a request from before this version still shows its price range, without scores or a deadline', () => {
  const range = { minVnd: 410000000, maxVnd: 440000000 };
  const quote = { version: 1, quotedAt: '2026-12-27T05:00:00.000Z', range, note: null, quotedBy: { id: 'i', name: 'Một' }, checklist: [{ id: 'a', label: 'A', result: 'PASS' }] };
  const old = stored({ quotes: [quote] });
  const customer = customerDetail(old);
  expect(customer).toMatchObject({ reviewDueAt: null, reappraisal: { used: 0, max: 2, requests: [] } });
  expect(customer.quote).toMatchObject({ range, priceVnd: null, averageScore: null, checklist: [{ score: null, result: 'PASS', note: null }] });
  expect(staffDetail({ ...old, draft: { checklist: [], note: null, range } }).draft).toEqual({ checklist: [], note: null, priceVnd: null });
});

test('notifications name the showroom’s steps only, newest first', () => {
  const history = [['SUBMIT', 1], ['CLAIM', 2], ['SAVE_REVIEW', 3], ['QUOTE', 4], ['REASSIGN', 5]]
    .map(([action, day]) => ({ action, at: `2027-01-0${day}T03:00:00.000Z`, actorName: 'Kiểm định Một', reason: 'nội bộ' }));
  const result = notificationsOf([{ id: 'r1', code: 'SR-1', history, notificationsReadAt: '2027-01-02T03:00:00.000Z' }]);
  expect(result).toEqual({ unreadCount: 1, items: [
    { kind: 'SELL', requestId: 'r1', code: 'SR-1', event: 'QUOTE', at: '2027-01-04T03:00:00.000Z', unread: true },
    { kind: 'SELL', requestId: 'r1', code: 'SR-1', event: 'CLAIM', at: '2027-01-02T03:00:00.000Z', unread: false },
  ] });
  expect(notificationsOf([{ id: 'r1', code: 'SR-1', history }]).unreadCount).toBe(2);
});

test('the note of a photo stays with that photo', () => {
  const photo = (id, label) => ({ id, label, type: 'IMAGE' });
  const [front, rear, own] = photoReviewOf({
    fields: [
      photo('photo_front', 'Đầu xe'), photo('photo_rear', 'Đuôi xe'),
      { id: 'note_photo_front', label: 'x', type: 'TEXT', group: 'PHOTO', part: 'note', about: 'photo_front' },
      { id: 'photo_other_1_name', type: 'TEXT', group: 'PHOTO_OTHER', slot: 1, part: 'name' },
      { ...photo('photo_other_1', 'Khác'), group: 'PHOTO_OTHER', slot: 1, part: 'photos' },
      { id: 'note_photo_other_1', type: 'TEXT', group: 'PHOTO_OTHER', slot: 1, part: 'note', about: 'photo_other_1' },
    ],
    evidence: ['photo_front', 'photo_rear', 'photo_other_1'].map(fieldId => ({ id: `f-${fieldId}`, fieldId })),
    submission: { answers: { note_photo_front: 'Vừa sơn lại', photo_other_1_name: 'Mâm', note_photo_other_1: 'Trầy nhẹ' } },
  });
  expect([front.customerNote, rear.customerNote, own.label, own.customerNote]).toEqual(['Vừa sơn lại', null, 'Mâm', 'Trầy nhẹ']);
});

import { describe, expect, test } from '@jest/globals';
import {
  CONTRACT_STATUSES, nextStatus, OPEN_SELL_REQUEST_STATUSES, SellRequestAction as A, SellRequestStatus as S,
} from '../src/helpers/sell_requests/domain/status.js';
import { buildChecklist, normalizeChecklist } from '../src/helpers/sell_requests/domain/checklist.js';
import { nextQuoteVersion, normalizeNote, normalizePrice } from '../src/helpers/sell_requests/domain/quote.js';
import { requireBeforeVisit, requireVisitDay, requireVisitPassed, resolveVisitTime, visitDayRange } from '../src/helpers/sell_requests/domain/visitTime.js';
import { getDefaultBaseSettings } from '../src/config/baseSettings.js';

const invalid = expect.objectContaining({ code: 'VALIDATION_ERROR', statusCode: 422 });
const conflict = expect.objectContaining({ code: 'SELL_REQUEST_STATE_CONFLICT', statusCode: 409 });

describe('sell request transitions', () => {
  const alreadyClaimed = expect.objectContaining({ code: 'SELL_REQUEST_ALREADY_CLAIMED', statusCode: 409 });
  const alreadySigned = expect.objectContaining({ code: 'CONTRACT_ALREADY_SIGNED', statusCode: 409 });
  const signed = [S.CONTRACT_SIGNED, S.AWAITING_HANDOVER, S.HANDOVER_REVIEW, S.CONSIGNMENT_ACTIVE];
  const afterConsigning = [S.CONTRACT_REVIEW, S.CONTRACT_APPROVED, ...signed];
  const allowed = {
    [A.EDIT]: { [S.SUBMITTED]: S.SUBMITTED },
    [A.REQUEST_REAPPRAISAL]: { [S.QUOTED]: S.IN_REVIEW },
    [A.CLAIM]: { [S.SUBMITTED]: S.IN_REVIEW },
    [A.SAVE_REVIEW]: { [S.IN_REVIEW]: S.IN_REVIEW },
    [A.QUOTE]: { [S.IN_REVIEW]: S.QUOTED, [S.QUOTED]: S.QUOTED },
    [A.REJECT]: { [S.IN_REVIEW]: S.REJECTED },
    [A.REASSIGN]: Object.fromEntries(OPEN_SELL_REQUEST_STATUSES
      .filter(status => status !== S.SUBMITTED && !afterConsigning.includes(status)).map(status => [status, status])),
    [A.ACCEPT]: { [S.QUOTED]: S.VISIT_SCHEDULED },
    [A.RESCHEDULE]: { [S.VISIT_SCHEDULED]: S.VISIT_SCHEDULED, [S.VISIT_MISSED]: S.VISIT_SCHEDULED },
    [A.WITHDRAW]: Object.fromEntries(OPEN_SELL_REQUEST_STATUSES.filter(status => !signed.includes(status)).map(status => [status, S.WITHDRAWN])),
    [A.ARRIVE]: { [S.VISIT_SCHEDULED]: S.INSPECTING },
    [A.MISS_VISIT]: { [S.VISIT_SCHEDULED]: S.VISIT_MISSED },
    [A.SAVE_INSPECTION]: { [S.INSPECTING]: S.INSPECTING },
    [A.CHANGE_PHOTOS]: { [S.INSPECTING]: S.INSPECTING },
    [A.DELAY_INSPECTION]: { [S.INSPECTING]: S.INSPECTING },
    [A.CHANGE_SLIPS]: { [S.OFFERED]: S.OFFERED },
    [A.CANCEL_DECISION]: { [S.SALE_AGREED]: S.OFFERED, [S.CONSIGNMENT_REQUESTED]: S.OFFERED, [S.RETURNED]: S.OFFERED },
    [A.OFFER]: { [S.INSPECTING]: S.OFFERED, [S.OFFERED]: S.OFFERED, [S.SALE_AGREED]: S.OFFERED },
    [A.RETURN_CAR]: { [S.INSPECTING]: S.RETURNED, [S.SALE_AGREED]: S.RETURNED },
    [A.SELL]: { [S.OFFERED]: S.SALE_AGREED },
    [A.CONSIGN]: { [S.OFFERED]: S.CONSIGNMENT_REQUESTED },
    [A.DECLINE_OFFER]: { [S.OFFERED]: S.RETURNED },
    [A.SEND_PURCHASE]: { [S.SALE_AGREED]: S.PURCHASE_REVIEW },
    [A.APPROVE_PURCHASE]: { [S.PURCHASE_REVIEW]: S.PURCHASE_APPROVED },
    [A.REJECT_PURCHASE]: { [S.PURCHASE_REVIEW]: S.SALE_AGREED },
    [A.CLAIM_CONTRACT]: { [S.CONSIGNMENT_REQUESTED]: S.CONSIGNMENT_REQUESTED },
    [A.REASSIGN_CONTRACT]: Object.fromEntries([S.CONSIGNMENT_REQUESTED, ...afterConsigning].map(status => [status, status])),
    [A.SAVE_CONTRACT]: { [S.CONSIGNMENT_REQUESTED]: S.CONSIGNMENT_REQUESTED },
    [A.SUBMIT_CONTRACT]: { [S.CONSIGNMENT_REQUESTED]: S.CONTRACT_REVIEW },
    [A.APPROVE_CONTRACT]: { [S.CONTRACT_REVIEW]: S.CONTRACT_APPROVED },
    [A.REJECT_CONTRACT]: { [S.CONTRACT_REVIEW]: S.CONSIGNMENT_REQUESTED },
    [A.REOPEN_CONTRACT]: { [S.CONTRACT_APPROVED]: S.CONSIGNMENT_REQUESTED },
    [A.CHANGE_PAGES]: { [S.CONTRACT_APPROVED]: S.CONTRACT_APPROVED },
    [A.SIGN_CONTRACT]: { [S.CONTRACT_APPROVED]: S.CONTRACT_SIGNED },
    [A.RECORD_PAYMENT]: { [S.CONTRACT_SIGNED]: S.CONTRACT_SIGNED },
    [A.VOID_PAYMENT]: { [S.AWAITING_HANDOVER]: S.CONTRACT_SIGNED, [S.CONSIGNMENT_ACTIVE]: S.CONTRACT_SIGNED },
    [A.STOP_CONTRACT]: Object.fromEntries([S.CONSIGNMENT_REQUESTED, S.CONTRACT_REVIEW, S.CONTRACT_APPROVED, S.CONTRACT_SIGNED]
      .map(status => [status, S.RETURNED])),
    [A.CLAIM_HANDOVER]: { [S.AWAITING_HANDOVER]: S.AWAITING_HANDOVER },
    [A.REASSIGN_HANDOVER]: { [S.AWAITING_HANDOVER]: S.AWAITING_HANDOVER, [S.HANDOVER_REVIEW]: S.HANDOVER_REVIEW },
    [A.SAVE_HANDOVER]: { [S.AWAITING_HANDOVER]: S.AWAITING_HANDOVER },
    [A.CHANGE_HANDOVER_FILES]: { [S.AWAITING_HANDOVER]: S.AWAITING_HANDOVER },
    [A.SUBMIT_HANDOVER]: { [S.AWAITING_HANDOVER]: S.HANDOVER_REVIEW },
    [A.APPROVE_HANDOVER]: { [S.HANDOVER_REVIEW]: S.CONSIGNMENT_ACTIVE },
    [A.REJECT_HANDOVER]: { [S.HANDOVER_REVIEW]: S.AWAITING_HANDOVER },
  };

  test('every action is covered, and only four states are final', () => {
    expect(Object.keys(allowed).sort()).toEqual(Object.values(A).filter(action => action !== A.SUBMIT).sort());
    expect(Object.values(S).filter(status => !OPEN_SELL_REQUEST_STATUSES.includes(status)).sort())
      .toEqual(['PURCHASE_APPROVED', 'REJECTED', 'RETURNED', 'WITHDRAWN']);
  });

  const refusal = (action, status) => {
    if (action === A.EDIT && status !== S.WITHDRAWN) return alreadyClaimed;
    return [A.WITHDRAW, A.STOP_CONTRACT].includes(action) && signed.includes(status) ? alreadySigned : conflict;
  };
  const cases = Object.keys(allowed).flatMap(action => Object.values(S).map(status => [action, status]));

  test.each(cases)('%s from %s', (action, status) => {
    const target = allowed[action][status];
    if (target) expect(nextStatus(action, status)).toBe(target);
    else expect(() => nextStatus(action, status)).toThrow(refusal(action, status));
  });

  test('ending a signed contract names the reason, and every contract state is open', () => {
    for (const status of signed) expect(() => nextStatus(A.WITHDRAW, status)).toThrow(alreadySigned);
    for (const status of signed.slice(1)) expect(() => nextStatus(A.STOP_CONTRACT, status)).toThrow(alreadySigned);
    expect(CONTRACT_STATUSES).toEqual([S.CONSIGNMENT_REQUESTED, ...afterConsigning]);
    expect(OPEN_SELL_REQUEST_STATUSES).toEqual(expect.arrayContaining([...CONTRACT_STATUSES]));
  });

  test('an unknown action is refused', () => {
    expect(() => nextStatus('DELETE', S.SUBMITTED)).toThrow(conflict);
  });
});

describe('checklist', () => {
  const item = { id: 'ENGINE', label: 'Động cơ', score: 8 };

  test('starts from the assessment criteria without results', () => {
    expect(buildChecklist({ criteria: [{ id: 'ENGINE', label: 'Động cơ', onsite: false }] }))
      .toEqual([{ id: 'ENGINE', label: 'Động cơ', score: null, result: null, note: null }]);
  });

  test('falls back to condition questions, or to an empty list', () => {
    const fields = [{ id: 'make', label: 'Hãng', type: 'TEXT' }, { id: 'body', label: 'Thân vỏ', type: 'SINGLE_CHOICE' }];
    expect(buildChecklist({ criteria: [], fields })).toEqual([{ id: 'body', label: 'Thân vỏ', score: null, result: null, note: null }]);
    expect(buildChecklist()).toEqual([]);
  });

  test('a draft accepts unanswered items and drops unknown properties', () => {
    expect(normalizeChecklist([{ ...item, label: ' Động cơ ', score: null, secret: 1 }]))
      .toEqual([{ id: 'ENGINE', label: 'Động cơ', score: null, result: null, note: null }]);
    expect(normalizeChecklist([])).toEqual([]);
  });

  test.each([[{ score: 10 }, 'PASS'], [{ score: 5 }, 'PASS'], [{ score: 4 }, 'FAIL'], [{ score: null, result: 'NEEDS_VISIT' }, 'NEEDS_VISIT']])('%j becomes %s', (input, result) => {
    expect(normalizeChecklist([{ ...item, ...input, note: 'Lý do' }], { complete: true })[0]).toMatchObject({ score: input.score, result });
  });

  test.each([
    ['not a list', null], ['an unknown result', [{ ...item, score: null, result: 'MAYBE' }]],
    ['a result chosen by hand', [{ ...item, score: null, result: 'PASS' }]], ['a score and a visit', [{ ...item, result: 'NEEDS_VISIT' }]],
    ['a score of 0', [{ ...item, score: 0 }]], ['a score of 11', [{ ...item, score: 11 }]], ['half a point', [{ ...item, score: 7.5 }]],
    ['a score as text', [{ ...item, score: '7' }]],
    ['a repeated id', [item, item]], ['an empty label', [{ ...item, label: ' ' }]],
    ['a long label', [{ ...item, label: 'x'.repeat(201) }]], ['a bad id', [{ ...item, id: 'a b' }]],
    ['too many items', Array.from({ length: 51 }, (_, index) => ({ ...item, id: `i${index}` }))],
  ])('rejects %s', (_name, items) => {
    expect(() => normalizeChecklist(items)).toThrow(invalid);
  });

  test('photos the customer sent replace the showroom criteria', () => {
    const photoItems = [{ id: 'photo_front', label: 'Đầu xe', photoIds: ['p1'] }];
    expect(buildChecklist({ criteria: [{ id: 'ENGINE', label: 'Động cơ' }] }, photoItems))
      .toEqual([{ id: 'photo_front', label: 'Đầu xe', score: null, result: null, note: null }]);
  });

  test('a finished checklist covers every photo item, under its own name', () => {
    const photoItems = [{ id: 'photo_front', label: 'Đầu xe' }];
    const front = { id: 'photo_front', label: 'Tên khác', score: 7 };
    expect(() => normalizeChecklist([item], { complete: true, photoItems })).toThrow(invalid);
    expect(normalizeChecklist([item], { photoItems })).toHaveLength(1);
    expect(normalizeChecklist([item, front], { complete: true, photoItems })[1].label).toBe('Đầu xe');
  });

  test('a failed item needs a note only when the result is sent', () => {
    const failed = { ...item, score: 4, note: '  ' };
    expect(normalizeChecklist([failed])[0].note).toBeNull();
    expect(() => normalizeChecklist([failed], { complete: true })).toThrow(invalid);
    expect(normalizeChecklist([{ ...failed, note: ' Lệch màu ' }], { complete: true })[0].note).toBe('Lệch màu');
    expect(() => normalizeChecklist([{ ...item, note: 'x'.repeat(1001) }])).toThrow(invalid);
  });

  test('a finished checklist needs at least one item and every result', () => {
    expect(() => normalizeChecklist([], { complete: true })).toThrow(invalid);
    expect(() => normalizeChecklist([item, { ...item, id: 'BODY', score: null }], { complete: true })).toThrow(invalid);
  });
});

describe('price and quotes', () => {
  test('a draft may miss the price, a quote may not', () => {
    expect(normalizePrice(undefined)).toBeNull();
    expect(normalizePrice(5)).toBe(5);
    expect(normalizePrice(10000000, { complete: true })).toBe(10000000);
  });

  test.each([null, undefined, 0, -1, 5e8 + 0.5, '500000000', 9999999, 100000000001])('a quote rejects %j', price => {
    expect(() => normalizePrice(price, { complete: true })).toThrow(invalid);
  });

  test('versions increase by one and stop at 20', () => {
    expect(nextQuoteVersion({ quotes: [] })).toBe(1);
    expect(nextQuoteVersion({ quotes: [{ version: 1 }] })).toBe(2);
    expect(() => nextQuoteVersion({ quotes: [{ version: 20 }] })).toThrow(invalid);
  });

  test('notes are trimmed and limited to 1,000 characters', () => {
    expect(normalizeNote('  ok ')).toBe('ok');
    expect(normalizeNote(' ')).toBeNull();
    expect(() => normalizeNote('x'.repeat(1001))).toThrow(invalid);
    expect(() => normalizeNote(5)).toThrow(invalid);
  });
});

describe('visit time', () => {
  // Wednesday 2026-12-30, 23:30 in Vietnam. Default hours: Monday to Saturday, 08:00 to 20:00.
  const now = Date.parse('2026-12-30T23:30:00+07:00');
  const { businessHours } = getDefaultBaseSettings();
  const resolve = (value, hours = businessHours) => resolveVisitTime(value, { now, businessHours: hours });

  test.each([
    ['the next day at opening', '2026-12-31T08:00:00+07:00'],
    ['two hours before closing', '2026-12-31T18:00:00+07:00'],
    ['the 30th day', '2027-01-29T10:00:00+07:00'],
  ])('accepts %s', (_name, value) => {
    expect(resolve(value)).toBe(new Date(value).toISOString());
  });

  test.each([
    ['the same day', '2026-12-30T23:45:00+07:00'], ['the past', '2026-12-29T10:00:00+07:00'],
    ['the 31st day', '2027-01-30T10:00:00+07:00'], ['a Sunday', '2027-01-03T10:00:00+07:00'],
    ['before opening', '2026-12-31T07:59:00+07:00'], ['under two hours before closing', '2026-12-31T18:01:00+07:00'], ['closing time', '2026-12-31T20:00:00+07:00'],
    ['text', 'tomorrow'], ['a missing value', undefined],
  ])('rejects %s', (_name, value) => {
    expect(() => resolve(value)).toThrow(invalid);
  });

  test.each(['2027-01-01', '2027-01-01T00:00:00.000Z', '2026-12-31T17:00:00.000Z'])('rejects the holiday stored as %s', holiday => {
    expect(() => resolve('2027-01-01T10:00:00+07:00', { ...businessHours, holidays: [holiday] })).toThrow(invalid);
    expect(resolve('2027-01-02T10:00:00+07:00', { ...businessHours, holidays: [holiday] })).toBeTruthy();
  });

  test('a visit can only be moved before it starts', () => {
    const visit = { scheduledAt: '2026-12-31T03:00:00.000Z' };
    const start = Date.parse(visit.scheduledAt);
    expect(() => requireBeforeVisit(visit, start - 1)).not.toThrow();
    expect(() => requireBeforeVisit(visit, start)).toThrow(conflict);
    expect(() => requireBeforeVisit(null, start)).toThrow(conflict);
  });

  test('arrival opens at midnight in Vietnam, a missed visit only after its time', () => {
    const visit = { scheduledAt: '2026-12-31T10:00:00+07:00' };
    const mismatch = expect.objectContaining({ code: 'VISIT_TIME_MISMATCH', statusCode: 409 });
    expect(() => requireVisitDay(visit, Date.parse('2026-12-30T23:59:59+07:00'))).toThrow(mismatch);
    expect(() => requireVisitDay(visit, Date.parse('2026-12-31T00:00:00+07:00'))).not.toThrow();
    expect(() => requireVisitDay(visit, Date.parse('2027-01-02T09:00:00+07:00'))).not.toThrow();
    expect(() => requireVisitPassed(visit, Date.parse(visit.scheduledAt))).toThrow(mismatch);
    expect(() => requireVisitPassed(visit, Date.parse(visit.scheduledAt) + 1)).not.toThrow();
  });

  test('a day filter covers one Vietnam day', () => {
    expect(visitDayRange('2026-12-31')).toEqual({ from: '2026-12-30T17:00:00.000Z', to: '2026-12-31T17:00:00.000Z' });
    for (const value of ['2026-02-30', '31/12/2026', undefined]) expect(() => visitDayRange(value)).toThrow(invalid);
  });
});

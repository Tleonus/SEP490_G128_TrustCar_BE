import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { withFormCatalog } from '../src/helpers/customer_cpo/domain/formCatalog.js';
import { createStaffSellRequestActions } from '../src/helpers/sell_requests/usecases/staffActions.js';
import { staffDetail } from '../src/helpers/sell_requests/views.js';
import { createSellRequestRepository } from '../src/repositories/sell_requests/sellRequestRepository.js';
import { fakeSellRequestCollection, sellRequestRecord } from './helpers/fakeSellRequests.js';
import { liveShapedConfig } from './helpers/valuationForm.js';

const { fields } = withFormCatalog(liveShapedConfig().policies[0]);
const labels = fields.filter(({ group, part }) => group === 'SELF' && part === 'result').map(({ label }) => label);
const answers = {
  make: 'VinFast', model: 'VF 8', year: 2023, mileage: 12000, vehicle_type: 'ELECTRIC', vehicle_color: 'Xanh rêu',
  vehicle_battery_health: 96, condition_1: 'pass', condition_2: 'fail', note_condition_2: 'Từng ngập nhẹ',
  note_condition_3: 'Chưa sửa gì', other_criterion_1_name: 'Lốp', other_criterion_1_result: 'GOOD',
  other_criterion_3_name: 'Mùi xe', other_criterion_3_note: 'Có mùi thuốc lá',
  photo_front: ['p1'], photo_other_2_name: 'Mâm trước phải', photo_other_2: ['p2'],
};
const asset = (id, fieldId) => ({ id, fieldId, phase: 'assessment', publicId: `private/${id}`, format: 'png' });
const snapshot = (change = {}) => ({
  templateKey: 'GASOLINE', revision: 7, submittedAt: '2026-12-28T03:00:00.000Z', fields, criteria: [],
  submission: { answers, evidenceIds: ['p1', 'p2'], assessment: { status: 'NEEDS_INFORMATION', score: 0.5 } },
  evidence: [asset('p2', 'photo_other_2'), asset('p1', 'photo_front')], ...change,
});
const stored = change => ({ id: 'request-1', ...sellRequestRecord({ assessmentSnapshot: snapshot(change) }) });

describe('Self-assessment as staff read it', () => {
  const { assessment } = staffDetail(stored());

  test('lists the car with labels, units and values the customer typed', () => {
    expect(assessment.vehicle[0]).toEqual({ id: 'vehicle_type', label: 'Loại xe', value: 'Điện', unit: null });
    expect(assessment.vehicle).toContainEqual({ id: 'vehicle_color', label: 'Màu sơn', value: 'Xanh rêu', unit: null });
    expect(assessment.vehicle).toContainEqual({ id: 'vehicle_battery_health', label: 'Tình trạng pin', value: 96, unit: '%' });
    expect(assessment.vehicle.map(({ id }) => id)).not.toContain('condition_1');
  });

  test('shows every item, keeping the rating of a form sent while ratings were asked', () => {
    expect(assessment.criteria.map(({ label, result, note, assessed }) => [label, result, note, assessed])).toEqual([
      [labels[0], 'Tốt', null, true], [labels[1], 'Có vấn đề', 'Từng ngập nhẹ', true], [labels[2], null, 'Chưa sửa gì', true],
      [labels[3], null, null, false], [labels[4], null, null, false],
    ]);
    expect(assessment.otherCriteria.map(({ label, result, note }) => [label, result, note]))
      .toEqual([['Lốp', 'Tốt', null], ['Mùi xe', null, 'Có mùi thuốc lá']]);
  });

  test('shows frame and body as two items on a form with comments only', () => {
    const submission = { ...snapshot().submission, answers: { note_condition_1_body: 'Sơn lại cửa trước' } };
    // A request stores only the questions the customer saw, so the rating questions are absent.
    const { criteria } = staffDetail(stored({ submission, fields: fields.filter(({ retired }) => !retired) })).assessment;
    expect(criteria).toHaveLength(6);
    expect(criteria.slice(0, 2)).toEqual([
      { id: 'note_condition_1', label: 'Khung gầm', result: null, note: null, assessed: false },
      { id: 'note_condition_1_body', label: 'Thân vỏ', result: null, note: 'Sơn lại cửa trước', assessed: true },
    ]);
  });

  test('names photos of other parts as the customer did and does not report unused places', () => {
    expect(assessment.evidence).toEqual([
      { id: 'p1', fieldId: 'photo_front', label: 'Đầu xe' }, { id: 'p2', fieldId: 'photo_other_2', label: 'Mâm trước phải' },
    ]);
    expect(assessment.photosNotSent).toHaveLength(8);
    expect(JSON.stringify(assessment)).not.toContain('private/');
  });

  test('keeps the plain list only for a request from before the groups', () => {
    const old = staffDetail({ id: 'request-1', ...sellRequestRecord() }).assessment;
    expect(old).toMatchObject({ vehicle: null, criteria: null, otherCriteria: null });
    expect(old.answers[0]).toEqual({ id: 'make', label: 'Hãng xe', value: 'Mazda' });
  });
});

describe('Inspection form for the second appraisal', () => {
  const inspector = { id: 'inspector-1', name: 'Kiểm định Một', roles: ['INSPECTOR_STAFF'] };
  const form = key => ({ revision: 2, groups: [{ key, label: key }] });
  let repository;
  beforeEach(() => { repository = createSellRequestRepository({ requests: fakeSellRequestCollection() }); });

  async function arrive(vehicleType, forms) {
    const templates = { findCurrent: jest.fn(async key => forms[key] ?? null) };
    const actions = createStaffSellRequestActions({
      sellRequests: repository, inspectionTemplates: templates, notify: () => {}, inspectionMedia: {}, customers: { namesOf: async () => new Map() },
      now: () => Date.parse('2026-12-29T04:00:00.000Z'),
    });
    const { ownerId, requestRef, ...data } = sellRequestRecord({
      status: 'VISIT_SCHEDULED', version: 1, assignee: { id: inspector.id, name: inspector.name }, visit: { scheduledAt: '2026-12-29T03:00:00.000Z' },
      assessmentSnapshot: snapshot({ submission: { ...snapshot().submission, answers: { ...answers, vehicle_type: vehicleType } } }),
    });
    const { id } = await repository.createIfAbsent({ ownerId, requestRef }, data);
    await actions.arrive(inspector, id, { version: 1 });
    return (await repository.findById(id)).inspection.items.map(item => item.id);
  }

  test('is the electric one once the showroom has published it', async () => {
    expect(await arrive('ELECTRIC', { GASOLINE: form('ENGINE'), ELECTRIC: form('BATTERY') })).toEqual(['BATTERY']);
  });
  test('falls back to the form the customer used', async () => {
    expect(await arrive('ELECTRIC', { GASOLINE: form('ENGINE') })).toEqual(['ENGINE']);
  });
  test('stays the usual one for every other type', async () => {
    expect(await arrive('HYBRID', { GASOLINE: form('ENGINE'), ELECTRIC: form('BATTERY') })).toEqual(['ENGINE']);
  });
});

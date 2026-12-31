import { describe, expect, test } from '@jest/globals';
import {
  missingPhotoIds, PHOTO_CATALOG, photoConfigProblems, withoutRetiredPhotos,
} from '../src/helpers/customer_cpo/domain/photoCatalog.js';
import { createValuationPolicy } from '../src/helpers/customer_cpo/valuationPolicy.js';

const text = (id, label = id) => ({ id, label, type: 'TEXT', required: true, config: { maxLength: 60 } });
const number = id => ({ id, label: id, type: 'NUMBER', required: true, config: { min: 0, integer: true } });
const image = id => ({ id, label: id, type: 'IMAGE', required: true, config: { minCount: 1, maxCount: 3 } });
const engine = { id: 'engine', label: 'Động cơ', type: 'SINGLE_CHOICE', required: true, config: { options: [
  { id: 'good', label: 'Tốt', result: 'PASS' }, { id: 'bad', label: 'Không tốt', result: 'FAIL' },
] } };

function config({ templateKey = 'GASOLINE', evidenceField = 'photo_engine_bay', extra = [] } = {}) {
  const vehicle = [text('make'), text('model'), number('year'), number('mileage')];
  return {
    pricingVersion: 'v1',
    pricing: { minimumSamples: 3, minimumInternalSamples: 1, listingMaxAgeDays: 90, saleMaxAgeDays: 180, yearRadius: 1,
      mileageToleranceKm: 30000, lowerPercentile: 0.25, upperPercentile: 0.75, queryLimit: 100, maxTimeMs: 800 },
    policies: [{
      templateKey, revision: 1, version: 'p1', minimumScore: 0, minimumCompleteness: 0,
      allowedAssessmentStatuses: ['PRELIMINARY_ELIGIBLE'], fields: [...vehicle, engine, image('old_photo'), ...extra],
      valuationFields: [...vehicle, image('old_valuation_photo')],
      criteria: { ENGINE: { verification: 'EVIDENCE', required: false, excludesOnFail: false, maxPoints: 1,
        answerField: 'engine', evidenceField } },
    }],
  };
}
const revision = templateKey => ({ templateKey, revision: 1, groups: [{ key: 'ENGINE', label: 'Động cơ' }] });
const policyFor = options => createValuationPolicy({
  config: config(options), revisions: { findCurrent: async key => revision(key), findRevision: async key => revision(key) },
});

describe('First assessment photo catalog', () => {
  test('holds the ten required and eight optional items in the approved order', () => {
    const names = needed => PHOTO_CATALOG.filter(item => item.required === needed).map(({ label }) => label);
    expect(names(true)).toEqual(['Đầu xe', 'Đuôi xe', 'Bên trái xe', 'Bên phải xe', 'Khoang máy', 'Bảng đồng hồ',
      'Khoang lái và ghế trước', 'Sàn và chân ghế lái', 'Khung cửa bên lái', 'Sàn cốp']);
    expect(names(false)).toEqual(['Chỗ trầy, móp hoặc hư hỏng', 'Hàng ghế sau', 'Dây an toàn', 'Dưới táp-lô', 'Gầm xe',
      'Lốp xe', 'Tem đăng kiểm', 'Lịch sử bảo dưỡng']);
    expect(PHOTO_CATALOG.slice(0, 10).every(({ config: { minCount, maxCount } }) => minCount === 1 && maxCount === 2)).toBe(true);
    expect(PHOTO_CATALOG.slice(10).map(({ config: { maxCount } }) => maxCount)).toEqual([5, 2, 2, 2, 2, 4, 1, 5]);
    expect(new Set(PHOTO_CATALOG.map(({ id }) => id)).size).toBe(18);
  });

  test.each(['GASOLINE', 'ELECTRIC'])('shows the catalog, with guidance, instead of configured photos on %s', async templateKey => {
    const policy = policyFor({ templateKey });
    const view = policy.templateView(await policy.templates.findCurrent(templateKey));
    const photos = view.fields.filter(({ type, group }) => type === 'IMAGE' && group !== 'PHOTO_OTHER');
    expect(photos).toEqual(PHOTO_CATALOG.map(item => ({ ...item })));
    expect(photos.every(({ guidance, illustration }) => guidance && illustration)).toBe(true);
    const pricing = await policy.policies.findApprovedForRevision(templateKey, 1);
    expect(pricing.fields.map(({ id }) => id)).toEqual(['make', 'model', 'year', 'mileage']);
  });

  test('refuses a criterion that points outside the catalog and names it without configured values', () => {
    expect(() => policyFor({ evidenceField: 'old_photo' })).toThrow('Invalid customer valuation policy.');
    expect(photoConfigProblems(config({ evidenceField: 'old_photo' })))
      .toEqual(['GASOLINE (mẫu 1): tiêu chí ENGINE trỏ tới mục ảnh không có trong danh mục']);
    expect(photoConfigProblems(config())).toEqual([]);
    expect(photoConfigProblems(null)).toEqual([]);
  });

  test('refuses an ordinary question that takes the id of a photo item', () => {
    const extra = [text('photo_front')];
    expect(() => policyFor({ extra })).toThrow();
    expect(photoConfigProblems(config({ extra }))).toEqual(['GASOLINE (mẫu 1): câu hỏi photo_front trùng mã với một mục ảnh']);
  });

  const requiredIds = PHOTO_CATALOG.filter(({ required }) => required).map(({ id }) => id);
  const answers = Object.fromEntries(requiredIds.map(id => [id, [`file-${id}`]]));
  const evidence = requiredIds.map(id => ({ id: `file-${id}`, fieldId: id }));

  test.each(requiredIds)('reports exactly %s when only that photo is missing', missing => {
    expect(missingPhotoIds({ ...answers, [missing]: [] }, evidence)).toEqual([missing]);
  });

  test('does not count one photo for several items', () => {
    expect(missingPhotoIds(answers, evidence)).toEqual([]);
    const reused = Object.fromEntries(requiredIds.map(id => [id, ['file-photo_front']]));
    expect(missingPhotoIds(reused, evidence)).toEqual(requiredIds.slice(1));
    expect(missingPhotoIds(undefined)).toEqual(requiredIds);
  });

  test('leaves out photos of retired questions and nothing else', () => {
    const saved = { make: 'Mazda', old_photo: ['p1'], unknown: 'kept' };
    expect(withoutRetiredPhotos(saved, [{ id: 'p1', fieldId: 'old_photo' }], [{ id: 'make' }]))
      .toEqual({ make: 'Mazda', unknown: 'kept' });
  });
});

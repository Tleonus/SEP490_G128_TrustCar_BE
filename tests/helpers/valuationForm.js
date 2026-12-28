import { CPO_CRITERIA } from '../../src/helpers/inspections/domain/criteria.js';

const text = (id, label, required, maxLength) => ({ id, label, type: 'TEXT', required, config: { maxLength } });
const number = (id, label, config) => ({ id, label, type: 'NUMBER', required: true, config: { ...config, integer: true } });
const options = [
  { id: 'pass', label: 'Tốt', result: 'PASS' }, { id: 'fail', label: 'Có vấn đề', result: 'FAIL' },
  { id: 'unknown', label: 'Không rõ', result: 'NOT_CHECKABLE' },
];
const photos = ['photo_door_frame', 'photo_driver_floor', 'photo_engine_bay', 'photo_dashboard', 'photo_dashboard'];

/** Same questions and criteria as the configuration deployed with release 2.4.0; the figures are made up. */
export function liveShapedConfig() {
  const vehicle = [
    text('make', 'Hãng xe', true, 60), text('model', 'Dòng xe', true, 100), text('variant', 'Phiên bản', false, 100),
    number('year', 'Năm sản xuất', { min: 1980, max: 2027 }),
    number('mileage', 'Số km đã đi', { min: 0, max: 2_000_000, unit: 'km' }),
  ];
  return {
    pricingVersion: 'test-1',
    pricing: { minimumSamples: 3, minimumInternalSamples: 1, listingMaxAgeDays: 90, saleMaxAgeDays: 180, yearRadius: 1,
      mileageToleranceKm: 30000, lowerPercentile: 0.25, upperPercentile: 0.75, queryLimit: 100, maxTimeMs: 2000 },
    policies: [{
      templateKey: 'GASOLINE', revision: 7, version: 'test-r7', minimumScore: 0.5, minimumCompleteness: 0.5,
      allowedAssessmentStatuses: ['PRELIMINARY_ELIGIBLE', 'NEEDS_INFORMATION'],
      fields: [...vehicle, ...CPO_CRITERIA.map(({ label }, index) => ({
        id: `condition_${index + 1}`, label, type: 'SINGLE_CHOICE', required: true, config: { options },
      }))],
      valuationFields: vehicle.map(field => ({ ...field, reuseFrom: field.id })),
      criteria: Object.fromEntries(CPO_CRITERIA.map(({ key }, index) => [key, {
        verification: 'EVIDENCE', evidenceField: photos[index], required: true, excludesOnFail: false, maxPoints: 1,
        answerField: `condition_${index + 1}`,
      }])),
      conditionPricing: { maxDiscountBps: 2000,
        rules: Object.fromEntries(CPO_CRITERIA.map(({ key }) => [key, { failDiscountBps: 500 }])) },
    }],
  };
}

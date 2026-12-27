import { describe, expect, test } from '@jest/globals';
import { checkPhotoConfig } from '../scripts/check-photo-config.js';

const field = (id, type, config) => ({ id, label: id, type, required: true, config });
const vehicle = [field('make', 'TEXT', { maxLength: 60 }), field('model', 'TEXT', { maxLength: 60 }),
  field('year', 'NUMBER', { min: 1900 }), field('mileage', 'NUMBER', { min: 0 })];
const config = (evidenceField, minimumScore = 0.123) => ({
  pricingVersion: 'secret-version',
  pricing: { minimumSamples: 3, minimumInternalSamples: 1, listingMaxAgeDays: 90, saleMaxAgeDays: 180, yearRadius: 1,
    mileageToleranceKm: 30000, lowerPercentile: 0.25, upperPercentile: 0.75, queryLimit: 100, maxTimeMs: 800 },
  policies: [{
    templateKey: 'ELECTRIC', revision: 7, version: 'secret-policy', minimumScore, minimumCompleteness: 0,
    allowedAssessmentStatuses: ['PRELIMINARY_ELIGIBLE'], valuationFields: vehicle,
    fields: [...vehicle, field('state', 'SINGLE_CHOICE', { options: [
      { id: 'a', label: 'Tốt', result: 'PASS' }, { id: 'b', label: 'Kém', result: 'FAIL' }] })],
    criteria: { BODY: { verification: 'EVIDENCE', required: true, excludesOnFail: false, maxPoints: 1,
      answerField: 'state', evidenceField } },
  }],
});

function run(value) {
  const lines = [];
  const { exitCode } = checkPhotoConfig({
    env: { TRUSTCAR_CPO_VALUATION_POLICY_JSON: typeof value === 'string' ? value : JSON.stringify(value) }, log: line => lines.push(line),
  });
  return { exitCode, output: lines.join('\n') };
}

describe('npm run check:photo-config', () => {
  test('accepts a criterion that uses the shared catalog', () => {
    expect(run(config('photo_left'))).toEqual({ exitCode: 0, output: 'Cấu hình ảnh dùng được.' });
  });

  test('names the wrong criterion and lists valid ids without printing configured values', () => {
    const { exitCode, output } = run(config('my_private_field'));
    expect(exitCode).toBe(1);
    expect(output).toContain('ELECTRIC (mẫu 7): tiêu chí BODY');
    expect(output).toContain('photo_front: Đầu xe');
    expect(output).toContain('photo_tires: Lốp xe (tự chọn)');
    expect(output).not.toMatch(/secret|my_private_field|0\.123/);
  });

  test.each([
    ['nothing', '', 'Chưa có'],
    ['broken JSON', '{secret', 'không phải JSON'],
    ['another mistake', config('photo_left', 5), 'còn sai ở chỗ khác'],
  ])('fails on %s', (_name, value, message) => {
    const { exitCode, output } = run(value);
    expect(exitCode).toBe(1);
    expect(output).toContain(message);
    expect(output).not.toContain('secret');
  });
});

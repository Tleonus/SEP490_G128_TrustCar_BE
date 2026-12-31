import { describe, expect, test } from '@jest/globals';
import {
  applicableFields, unnamedFieldIds, withFormCatalog, withoutOtherTypes,
} from '../src/helpers/customer_cpo/domain/formCatalog.js';
import { createValuationPolicy } from '../src/helpers/customer_cpo/valuationPolicy.js';
import { CPO_CRITERIA } from '../src/helpers/inspections/domain/criteria.js';
import { createSaveAssessmentDraft } from '../src/helpers/customer_cpo/usecases/saveAssessmentDraft.js';
import { createSubmitAssessment } from '../src/helpers/customer_cpo/usecases/submitAssessment.js';
import { PHOTO_CATALOG } from '../src/helpers/customer_cpo/domain/photoCatalog.js';
import { liveShapedConfig } from './helpers/valuationForm.js';

const revision = { templateKey: 'GASOLINE', revision: 7, groups: CPO_CRITERIA.map(({ key, label }) => ({ key, label, required: true })) };
const revisions = { findCurrent: async () => revision, findRevision: async () => revision };

async function publishedForm(change = config => config) {
  const policy = createValuationPolicy({ config: change(liveShapedConfig()), revisions });
  return policy.templateView(await policy.templates.findCurrent('GASOLINE'));
}
const byId = ({ fields }) => new Map(fields.map(field => [field.id, field]));
const required = (fields, type) => applicableFields(fields, { vehicle_type: type })
  .filter(field => field.required && field.type !== 'IMAGE').map(({ id }) => id);

describe('Self-assessment form catalog', () => {
  test('adds every new question to the configuration that is already deployed', async () => {
    const form = await publishedForm();
    const fields = byId(form);
    expect(form.fields[0]).toMatchObject({ id: 'vehicle_type', required: true, group: 'VEHICLE' });
    expect(fields.get('vehicle_type').config.options.map(({ label }) => label)).toEqual(['Xăng', 'Dầu', 'Hybrid', 'Điện']);
    expect(fields.get('vehicle_color').config.suggestions).toContain('Vàng cát');
    expect(fields.size).toBe(form.fields.length);
    expect(form.fields.length).toBeLessThanOrEqual(120);
    expect(form.fields.filter(({ group }) => group === 'SELF_OTHER')).toHaveLength(10);
    expect(form.fields.filter(({ group }) => group === 'PHOTO_OTHER')).toHaveLength(15);
    const notes = form.fields.filter(({ group }) => group === 'PHOTO');
    expect(notes).toHaveLength(18);
    expect(notes[0]).toEqual({
      id: 'note_photo_front', label: 'Ghi chú ảnh: Đầu xe', type: 'TEXT', required: false, config: { maxLength: 300 },
      group: 'PHOTO', part: 'note', about: 'photo_front',
    });
  });

  test('asks each type only for what fits it', async () => {
    const { fields } = await publishedForm();
    const common = ['vehicle_type', 'make', 'model', 'year', 'mileage', 'vehicle_body_type', 'vehicle_color'];
    for (const type of ['GASOLINE', 'DIESEL', 'HYBRID']) {
      expect(required(fields, type)).toEqual([...common, 'vehicle_transmission']);
    }
    expect(required(fields, 'ELECTRIC')).toEqual([...common, 'vehicle_battery_ownership']);
    const electric = applicableFields(fields, { vehicle_type: 'ELECTRIC' }).map(({ id }) => id);
    expect(electric).toContain('vehicle_range_km');
    expect(electric).not.toContain('vehicle_engine_litres');
    expect(applicableFields(fields, { vehicle_type: 'HYBRID' }).map(({ id }) => id))
      .toEqual(expect.arrayContaining(['vehicle_engine_litres', 'vehicle_battery_kwh', 'vehicle_hybrid_kind']));
  });

  test('asks for comments with instructions, frame and body apart, and no rating', async () => {
    const asked = (await publishedForm()).fields.filter(({ group }) => group === 'SELF');
    const rest = CPO_CRITERIA.slice(1).map(({ label }) => label);
    expect(asked.map(({ label }) => label)).toEqual(['Khung gầm', 'Thân vỏ', ...rest]);
    expect(asked.slice(0, 3).map(({ id }) => id)).toEqual(['note_condition_1', 'note_condition_1_body', 'note_condition_2']);
    for (const field of asked) {
      expect(field).toMatchObject({ type: 'TEXT', required: false, part: 'note', config: { maxLength: 500 } });
      expect(field.guidance.length).toBeGreaterThan(40);
    }
    const all = JSON.stringify((await publishedForm()).fields);
    expect(all).not.toContain('"part":"result"');
    expect(all).not.toContain('retired');
  });

  test('lets the catalog win over a configured question with the same id', async () => {
    const form = await publishedForm(config => {
      config.policies[0].fields.push({ id: 'vehicle_color', label: 'Màu', type: 'NUMBER', required: true, config: {} });
      return config;
    });
    expect(form.fields.filter(({ id }) => id === 'vehicle_color')).toEqual([expect.objectContaining({ label: 'Màu sơn' })]);
  });

  test('does not hide a broken configuration', () => {
    expect(withFormCatalog({ fields: null }).fields).toBeNull();
    expect(() => createValuationPolicy({ config: { ...liveShapedConfig(), policies: [{}] }, revisions })).toThrow();
  });
});

describe('Rules across answers', () => {
  const { fields } = withFormCatalog(liveShapedConfig().policies[0]);

  test('drops answers that do not fit the type, and nothing before a type is chosen', () => {
    const answers = { make: 'VinFast', vehicle_transmission: 'CVT', vehicle_range_km: 400, note_condition_1: 'Ổn' };
    expect(withoutOtherTypes(fields, answers)).toBe(answers);
    expect(withoutOtherTypes(fields, { ...answers, vehicle_type: 'ELECTRIC' }))
      .toEqual({ make: 'VinFast', vehicle_type: 'ELECTRIC', vehicle_range_km: 400, note_condition_1: 'Ổn' });
    expect(withoutOtherTypes(fields, { ...answers, vehicle_type: 'DIESEL' })).not.toHaveProperty('vehicle_range_km');
  });

  test('names the customer’s own items that were filled in without a name', () => {
    expect(unnamedFieldIds(fields, {
      other_criterion_1_name: 'Lốp', other_criterion_1_result: 'GOOD',
      other_criterion_2_result: 'PROBLEM', other_criterion_3_note: 'Có mùi',
      photo_other_1: ['a'], photo_other_2: [], photo_other_3_name: 'Mâm', photo_other_3: ['b'],
    })).toEqual(['other_criterion_2_name', 'other_criterion_3_name', 'photo_other_1_name']);
    expect(unnamedFieldIds(fields, {})).toEqual([]);
  });
});

describe('Saving and submitting the new form', () => {
  const actor = { id: 'user-1', customerId: 'customer-1' };
  const evidence = PHOTO_CATALOG.filter(item => item.required)
    .map(({ id }) => ({ id: `file-${id}`, fieldId: id, phase: 'assessment' }));
  const photos = Object.fromEntries(evidence.map(({ id, fieldId }) => [fieldId, [id]]));
  const car = { make: 'KIA', model: 'Seltos', year: 2021, mileage: 30000 };
  const full = { ...car, vehicle_type: 'GASOLINE', vehicle_body_type: 'SUV', vehicle_color: 'Tím', vehicle_transmission: 'CVT' };

  function desk(record = null) {
    const policy = createValuationPolicy({ config: liveShapedConfig(), revisions });
    let saved = record;
    const drafts = {
      findByOwner: async () => structuredClone(saved),
      create: async data => { saved = { id: 'draft-1', version: 1, evidence, ...data }; return saved; },
      updateIfCurrent: async (_expected, changes) => { saved = { ...saved, ...changes, version: saved.version + 1 }; return saved; },
    };
    const media = { belongsToDraft: async ({ evidenceId }) => evidence.some(({ id }) => id === evidenceId) };
    const save = createSaveAssessmentDraft({ templates: policy.templates, drafts, evidence: media });
    const submit = createSubmitAssessment({ templates: policy.templates, drafts, evidence: media, scoring: policy.scoring });
    return {
      record: () => saved,
      save: answers => save(actor, { ...(saved ? { draftId: saved.id } : { templateKey: 'GASOLINE' }), revision: 7, answers }),
      submit: () => submit(actor, { draftId: 'draft-1', revision: 7 }),
      priced: () => policy.prepareVehicle(saved, car),
    };
  }

  async function submitted(answers) {
    const form = desk();
    await form.save(answers);
    await form.save(photos);
    return { form, result: await form.submit() };
  }

  test('keeps a typed colour, and switching to electric drops only what no longer fits', async () => {
    const form = desk();
    expect((await form.save(full)).answers.vehicle_color).toBe('Tím');
    const electric = await form.save({ vehicle_type: 'ELECTRIC' });
    expect(electric.answers).not.toHaveProperty('vehicle_transmission');
    expect(electric.answers).toMatchObject({ make: 'KIA', vehicle_color: 'Tím' });
    expect(electric.missingFieldIds).toContain('vehicle_battery_ownership');
    expect(electric.missingFieldIds).not.toContain('vehicle_transmission');
  });

  test('refuses a rating the form does not offer and a comment that is too long', async () => {
    await expect(desk().save({ other_criterion_1_result: 'PASS' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(desk().save({ note_condition_1: 'a'.repeat(501) })).rejects.toMatchObject({
      errors: [expect.objectContaining({ field: 'answers.note_condition_1' })],
    });
  });

  test('drops ratings an older draft still holds, so they change neither the result nor the price', async () => {
    const rated = await submitted({ ...full, condition_1: 'pass', condition_2: 'fail', note_condition_2: 'Từng ngập nhẹ',
      other_criterion_1_name: 'Lốp', other_criterion_1_result: 'PROBLEM', other_criterion_1_note: 'Mòn' });
    const plain = await submitted(full);
    const { answers } = rated.form.record().submission;
    expect(answers).toMatchObject({ note_condition_2: 'Từng ngập nhẹ', other_criterion_1_note: 'Mòn' });
    expect(Object.keys(answers).filter(id => /^condition_|_result$/.test(id))).toEqual([]);
    expect(rated.result.assessment).toEqual(plain.result.assessment);
    expect(rated.result.assessment).toMatchObject({ status: 'NEEDS_INFORMATION', score: null });
    const priced = await rated.form.priced();
    expect(priced).toEqual(await plain.form.priced());
    expect(priced.condition.criteria.every(({ discountBps }) => discountBps === 0)).toBe(true);
  });

  test('a form submitted while ratings were asked keeps its price', async () => {
    const { form } = await submitted(full);
    form.record().submission.answers.condition_2 = 'fail';
    const { condition } = await form.priced();
    expect(condition.criteria.some(({ outcome, discountBps }) => outcome === 'FAIL' && discountBps > 0)).toBe(true);
  });

  test('needs a name for the customer’s own items and keeps the draft', async () => {
    const form = desk();
    await form.save({ ...full, other_criterion_2_note: 'Có mùi lạ' });
    await form.save(photos);
    await expect(form.submit()).rejects.toMatchObject({
      code: 'VALIDATION_ERROR', statusCode: 422, errors: [expect.objectContaining({ field: 'other_criterion_2_name' })],
    });
    expect(form.record().status).toBe('DRAFT');
    await form.save({ other_criterion_2_name: 'Mùi xe' });
    await expect(form.submit()).resolves.toMatchObject({ status: 'SUBMITTED' });
  });

  test('opens a draft from before this release without losing anything', async () => {
    const answers = { ...car, condition_1: 'pass', ...photos };
    const form = desk({ id: 'draft-1', ownerId: 'customer-1', status: 'DRAFT', templateKey: 'GASOLINE', revision: 7, version: 3, evidence, answers });
    const saved = await form.save({});
    expect(saved.answers).toEqual(answers);
    expect(saved.missingFieldIds).toEqual(['vehicle_type', 'vehicle_body_type', 'vehicle_color']);
  });
});

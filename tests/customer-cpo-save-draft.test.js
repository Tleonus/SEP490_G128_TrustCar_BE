import { describe, expect, jest, test } from '@jest/globals';
import { QuestionType } from '../src/helpers/inspections/domain/formDefinition.js';
import { createSaveAssessmentDraft } from '../src/helpers/customer_cpo/usecases/saveAssessmentDraft.js';

const actor = { id: 'user-1', customerId: 'customer-1' };
const template = {
  templateKey: 'GASOLINE',
  revision: 3,
  fields: [
    { id: 'mileage', type: QuestionType.NUMBER, required: true, config: { min: 0, integer: true } },
    { id: 'notes', type: QuestionType.TEXT, required: false, config: { maxLength: 100 } },
    { id: 'bodyPhotos', type: QuestionType.IMAGE, required: true, config: { minCount: 2, maxCount: 3 } },
    { id: 'optionalPhotos', type: QuestionType.IMAGE, required: false, config: { minCount: 1, maxCount: 2 } },
  ],
};
const base = { templateKey: template.templateKey, revision: template.revision };
const existing = {
  id: 'draft-1', ownerId: actor.customerId, status: 'DRAFT', version: 1, ...base, answers: { mileage: 9000 },
};

function makeFixture(saved = [existing]) {
  const records = new Map(saved.map(draft => [draft.id, structuredClone(draft)]));
  const templates = {
    findCurrent: jest.fn(async () => template),
    findRevision: jest.fn(async () => template),
  };
  const drafts = {
    findByOwner: jest.fn(async (id, ownerId) => {
      const record = records.get(id);
      return record?.ownerId === ownerId ? structuredClone(record) : null;
    }),
    create: jest.fn(async (props) => {
      const record = { id: 'draft-new', version: 1, ...props };
      records.set(record.id, structuredClone(record));
      return record;
    }),
    updateIfCurrent: jest.fn(async (expected, changes) => {
      const record = records.get(expected.id);
      if (!record || Object.entries(expected).some(([key, value]) => record[key] !== value)) return null;
      const savedDraft = { ...record, ...changes, version: record.version + 1 };
      records.set(record.id, structuredClone(savedDraft));
      return savedDraft;
    }),
  };
  const evidence = { belongsToDraft: jest.fn(async ({ draftId, evidenceId, ownerId }) => (
    ownerId === actor.customerId && draftId === existing.id && ['photo-1', 'photo-2'].includes(evidenceId)
  )) };
  const save = createSaveAssessmentDraft({ templates, drafts, evidence });
  return { save, records, templates, drafts, evidence };
}

describe('Customer CPO assessment draft', () => {
  test('creates a draft under the authenticated owner using the current revision and reports missing fields', async () => {
    const { save, drafts, templates } = makeFixture([]);
    const result = await save(actor, { ...base, ownerId: 'customer-2', answers: { mileage: 0 } });

    expect(templates.findCurrent).toHaveBeenCalledWith(template.templateKey);
    expect(drafts.create).toHaveBeenCalledWith({
      ownerId: actor.customerId, status: 'DRAFT', ...base, answers: { mileage: 0 },
    });
    expect(result).toEqual({ id: 'draft-new', status: 'DRAFT', ...base, answers: { mileage: 0 }, missingFieldIds: ['bodyPhotos'] });
  });

  test('edits the saved revision and saves a partial set of verified images', async () => {
    const { save, templates, evidence, drafts } = makeFixture();
    templates.findCurrent.mockResolvedValue({ ...template, revision: 4 });

    const partial = await save(actor, { draftId: existing.id, ...base, answers: { bodyPhotos: ['photo-1'] } });
    expect(partial.answers).toEqual({ mileage: 9000, bodyPhotos: ['photo-1'] });
    expect(partial.missingFieldIds).toEqual(['bodyPhotos']);
    expect(evidence.belongsToDraft).toHaveBeenCalledWith({
      evidenceId: 'photo-1', draftId: existing.id, ownerId: actor.customerId, fieldId: 'bodyPhotos',
    });
    expect(templates.findCurrent).not.toHaveBeenCalled();
    expect(templates.findRevision).toHaveBeenCalledWith(template.templateKey, 3);
    expect(drafts.updateIfCurrent).toHaveBeenCalledWith({
      id: existing.id, ownerId: actor.customerId, status: 'DRAFT', ...base, version: 1,
    }, { answers: partial.answers });

    const complete = await save(actor, { draftId: existing.id, ...base, answers: { bodyPhotos: ['photo-1', 'photo-2'] } });
    expect(complete.missingFieldIds).toEqual([]);
  });

  test('refuses one photo for two questions', async () => {
    const { save, drafts } = makeFixture();
    await expect(save(actor, { draftId: existing.id, ...base, answers: { bodyPhotos: ['photo-1'], optionalPhotos: ['photo-1'] } }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', errors: [{ field: 'answers.optionalPhotos' }] });
    expect(drafts.updateIfCurrent).not.toHaveBeenCalled();
  });

  test('keeps saving a draft that holds photos of a question no longer asked', async () => {
    const { save } = makeFixture([{ ...existing, answers: { mileage: 9000, oldPhotos: ['old-1'] },
      evidence: [{ id: 'old-1', fieldId: 'oldPhotos', phase: 'assessment' }] }]);
    const result = await save(actor, { draftId: existing.id, ...base, answers: { notes: 'Xe tốt' } });
    expect(result.answers).toEqual({ mileage: 9000, notes: 'Xe tốt' });
  });

  test('allows a customer to clear an answer or image without changing other fields', async () => {
    const { save } = makeFixture([{ ...existing, answers: { ...existing.answers, notes: 'old', bodyPhotos: ['photo-1'] } }]);
    const result = await save(actor, { draftId: existing.id, ...base, answers: { notes: null, bodyPhotos: [] } });
    expect(result.answers).toEqual({ mileage: 9000 });
    expect(result.missingFieldIds).toEqual(['bodyPhotos']);
  });

  test.each([
    [null, 401, 'UNAUTHENTICATED'],
    [{ id: 'staff-1' }, 403, 'FORBIDDEN'],
  ])('rejects callers without the required identity', async (caller, statusCode, code) => {
    const { save, drafts, templates, evidence } = makeFixture();
    await expect(save(caller, { ...base, draftId: existing.id })).rejects.toMatchObject({ statusCode, code });
    expect(drafts.findByOwner).not.toHaveBeenCalled();
    expect(templates.findRevision).not.toHaveBeenCalled();
    expect(evidence.belongsToDraft).not.toHaveBeenCalled();
  });

  test('conceals missing or foreign drafts even if the read port returns a foreign record', async () => {
    const { save, records, drafts, templates, evidence } = makeFixture();
    const otherActor = { id: 'user-2', customerId: 'customer-2' };
    const error = { statusCode: 404, code: 'ASSESSMENT_DRAFT_NOT_FOUND', message: 'Không tìm thấy bản nháp.' };
    await expect(save(otherActor, { ...base, draftId: 'missing' })).rejects.toMatchObject(error);
    drafts.findByOwner.mockResolvedValueOnce(existing);
    await expect(save(otherActor, { ...base, draftId: existing.id })).rejects.toMatchObject(error);
    expect(templates.findRevision).not.toHaveBeenCalled();
    expect(evidence.belongsToDraft).not.toHaveBeenCalled();
    expect(drafts.updateIfCurrent).not.toHaveBeenCalled();
    expect(records.get(existing.id)).toEqual(existing);
  });

  test('rejects a missing template, a stale revision for new drafts and revision changes on edits', async () => {
    const { save, records, drafts, templates } = makeFixture();
    templates.findCurrent.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...template, revision: 4 });

    await expect(save(actor, base)).rejects.toMatchObject({ code: 'ASSESSMENT_TEMPLATE_NOT_AVAILABLE' });
    await expect(save(actor, base)).rejects.toMatchObject({ code: 'ASSESSMENT_REVISION_CONFLICT' });
    await expect(save(actor, { draftId: existing.id, ...base, revision: 4 }))
      .rejects.toMatchObject({ code: 'ASSESSMENT_REVISION_CONFLICT' });
    expect(drafts.create).not.toHaveBeenCalled();
    expect(drafts.updateIfCurrent).not.toHaveBeenCalled();
    expect(records.get(existing.id)).toEqual(existing);
  });

  test.each([
    [{ mileage: '12000' }, 'answers.mileage'],
    [{ mileage: -1 }, 'answers.mileage'],
    [{ notes: undefined }, 'answers.notes'],
    [{ bodyPhotos: ['photo-1', 'photo-1'] }, 'answers.bodyPhotos'],
    [{ outsideTemplate: 'value' }, 'answers'],
  ])('rejects invalid answers without modifying the saved draft', async (answers, field) => {
    const { save, records, drafts, evidence } = makeFixture();
    await expect(save(actor, { ...base, draftId: existing.id, answers })).rejects.toMatchObject({
      statusCode: 422, code: 'VALIDATION_ERROR', errors: [{ field }],
    });
    expect(evidence.belongsToDraft).not.toHaveBeenCalled();
    expect(drafts.updateIfCurrent).not.toHaveBeenCalled();
    expect(records.get(existing.id)).toEqual(existing);
  });

  test('requires evidence associated with the saved draft and hides foreign image identifiers', async () => {
    const { save, records, drafts } = makeFixture();
    const foreign = { bodyPhotos: ['other-draft-photo'], mileage: 12000 };
    const error = { statusCode: 404, code: 'ASSESSMENT_EVIDENCE_NOT_FOUND', message: 'Không tìm thấy bằng chứng phù hợp với hồ sơ.' };
    await expect(save(actor, { ...base, draftId: existing.id, answers: foreign })).rejects.toMatchObject(error);
    await expect(save(actor, { ...base, answers: { bodyPhotos: ['photo-1'] } })).rejects.toMatchObject(error);
    expect(drafts.updateIfCurrent).not.toHaveBeenCalled();
    expect(drafts.create).not.toHaveBeenCalled();
    expect(records.get(existing.id)).toEqual(existing);
  });

  test('keeps a non-draft record locked and avoids reading evidence or templates', async () => {
    const { save, templates, drafts, evidence } = makeFixture([{ ...existing, status: 'SUBMITTED' }]);
    await expect(save(actor, { ...base, draftId: existing.id, answers: { bodyPhotos: ['photo-1'] } }))
      .rejects.toMatchObject({ statusCode: 409, code: 'ASSESSMENT_DRAFT_LOCKED' });
    expect(templates.findRevision).not.toHaveBeenCalled();
    expect(evidence.belongsToDraft).not.toHaveBeenCalled();
    expect(drafts.updateIfCurrent).not.toHaveBeenCalled();
  });

  test('checks the record version on write and preserves a concurrent change', async () => {
    const { save, records, evidence } = makeFixture();
    const concurrent = { ...existing, version: 2, answers: { mileage: 13000 } };
    evidence.belongsToDraft.mockImplementationOnce(async () => {
      records.set(existing.id, concurrent);
      return true;
    });
    await expect(save(actor, { ...base, draftId: existing.id, answers: { bodyPhotos: ['photo-1'] } }))
      .rejects.toMatchObject({ statusCode: 409, code: 'ASSESSMENT_DRAFT_CONFLICT' });
    expect(records.get(existing.id)).toEqual(concurrent);
  });
});

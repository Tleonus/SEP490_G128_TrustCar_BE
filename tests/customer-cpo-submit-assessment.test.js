import { describe, expect, jest, test } from '@jest/globals';
import { AssessmentVerification, PreliminaryAssessmentResult } from '../src/helpers/customer_cpo/domain/assessmentScore.js';
import { InspectionResult } from '../src/helpers/inspections/domain/criteria.js';
import { QuestionType } from '../src/helpers/inspections/domain/formDefinition.js';
import { createSaveAssessmentDraft } from '../src/helpers/customer_cpo/usecases/saveAssessmentDraft.js';
import { createSubmitAssessment } from '../src/helpers/customer_cpo/usecases/submitAssessment.js';

const actor = { id: 'user-1', customerId: 'customer-1' };
const revision = { templateKey: 'GASOLINE', revision: 3 };
const command = { draftId: 'draft-1', revision: revision.revision };
const submittedAt = '2026-11-29T15:05:00.000Z';
const { ELIGIBLE, INELIGIBLE, NEEDS_INFORMATION } = PreliminaryAssessmentResult;
const template = {
  ...revision,
  criterionIds: ['BODY', 'ODO', 'ROAD'],
  fields: [
    { id: 'mileage', type: QuestionType.NUMBER, required: true, config: { min: 0, integer: true } },
    { id: 'bodyState', type: QuestionType.SINGLE_CHOICE, required: true, config: { options: [
      { id: 'sound', label: 'Không hư hỏng nặng', result: InspectionResult.PASS },
      { id: 'damaged', label: 'Hư hỏng nặng', result: InspectionResult.FAIL },
    ] } },
    { id: 'odoPhotos', type: QuestionType.IMAGE, required: true, config: { minCount: 1, maxCount: 2 } },
  ],
};
const policy = {
  ...revision,
  version: 'policy-3',
  minimumScore: 1,
  minimumCompleteness: 1,
  criteria: {
    BODY: { verification: AssessmentVerification.DECLARATION, required: true, excludesOnFail: true, maxPoints: 3 },
    ODO: { verification: AssessmentVerification.EVIDENCE, required: true, excludesOnFail: false, maxPoints: 1 },
    ROAD: { verification: AssessmentVerification.IN_PERSON, required: false, excludesOnFail: false },
  },
};
const completeAnswers = { mileage: 9000, bodyState: 'sound', odoPhotos: ['photo-1'] };
const draft = {
  id: command.draftId, ownerId: actor.customerId, status: 'DRAFT', version: 2, ...revision, answers: completeAnswers,
};

function fixture(record = draft) {
  const records = new Map(record ? [[record.id, structuredClone(record)]] : []);
  const drafts = {
    findByOwner: jest.fn(async (id, ownerId) => {
      const saved = records.get(id);
      return saved?.ownerId === ownerId ? structuredClone(saved) : null;
    }),
    create: jest.fn(async (data) => {
      const created = { ...data, id: command.draftId, version: 1 };
      records.set(created.id, structuredClone(created));
      return created;
    }),
    updateIfCurrent: jest.fn(async (expected, changes) => {
      const saved = records.get(expected.id);
      if (!saved || Object.entries(expected).some(([field, value]) => saved[field] !== value)) return null;
      const next = structuredClone({ ...saved, ...changes, version: saved.version + 1 });
      records.set(next.id, next);
      return next;
    }),
  };
  const templates = {
    findCurrent: jest.fn(async () => template),
    findRevision: jest.fn(async () => template),
  };
  const evidence = { belongsToDraft: jest.fn(async ({ draftId, ownerId, evidenceId }) => (
    draftId === command.draftId && ownerId === actor.customerId && evidenceId === 'photo-1'
  )) };
  const scoring = { prepare: jest.fn(async ({ answers, verifiedEvidenceIds }) => ({
    policy,
    results: {
      BODY: { outcome: template.fields[1].config.options.find(option => option.id === answers.bodyState)?.result },
      ODO: { outcome: InspectionResult.PASS, evidenceVerified: verifiedEvidenceIds.includes('photo-1') },
      ROAD: { outcome: InspectionResult.PASS },
    },
  })) };
  const deps = { drafts, templates, evidence, scoring };
  return { ...deps, records, save: createSaveAssessmentDraft(deps),
    submit: createSubmitAssessment({ ...deps, now: () => new Date(submittedAt) }) };
}

describe('Submit customer CPO assessment', () => {
  test('submits a T002 draft with its original revision after the current template changes', async () => {
    const { save, submit, records, templates, scoring, evidence, drafts } = fixture(null);
    const saved = await save(actor, { ...revision, answers: { mileage: 9000, bodyState: 'sound' } });
    await save(actor, { ...revision, draftId: saved.id, answers: { odoPhotos: ['photo-1'] } });
    templates.findCurrent.mockResolvedValue({ ...template, revision: 4 });
    templates.findCurrent.mockClear();
    templates.findRevision.mockClear();
    drafts.updateIfCurrent.mockClear();
    evidence.belongsToDraft.mockClear();

    const result = await submit(actor, { ...command, results: { ODO: { outcome: 'FAIL' } }, ownerId: 'other' });

    expect(result).toMatchObject({ id: saved.id, status: 'SUBMITTED', ...revision, submittedAt,
      assessment: { status: ELIGIBLE, score: 1, completeness: 1, inPersonCriterionIds: ['ROAD'] }, missingFieldIds: [] });
    expect(templates.findCurrent).not.toHaveBeenCalled();
    expect(templates.findRevision).toHaveBeenCalledWith('GASOLINE', 3);
    expect(evidence.belongsToDraft).toHaveBeenCalledWith({ draftId: saved.id, ownerId: actor.customerId, evidenceId: 'photo-1', fieldId: 'odoPhotos' });
    expect(scoring.prepare).toHaveBeenCalledWith({ template, answers: completeAnswers, verifiedEvidenceIds: ['photo-1'] });
    expect(drafts.updateIfCurrent).toHaveBeenCalledWith({
      id: saved.id, ownerId: actor.customerId, status: 'DRAFT', ...revision, version: 2,
    }, expect.objectContaining({ status: 'SUBMITTED', submittedAt, submittedBy: actor.id }));
    expect(records.get(saved.id)).toMatchObject({ submission: {
      answers: completeAnswers, evidenceIds: ['photo-1'], policyVersion: 'policy-3',
      assessment: result.assessment, missingFieldIds: [],
    } });
  });

  test.each([undefined, []])('refuses a missing required photo and keeps the draft unchanged (%p)', async odoPhotos => {
    const saved = { ...draft, answers: { mileage: 9000, bodyState: 'sound', ...(odoPhotos ? { odoPhotos } : {}) } };
    const { submit, records, scoring, drafts } = fixture(saved);

    await expect(submit(actor, command)).rejects.toMatchObject({
      statusCode: 422, code: 'ASSESSMENT_PHOTOS_REQUIRED', errors: [{ field: 'odoPhotos' }],
    });
    expect(scoring.prepare).not.toHaveBeenCalled();
    expect(drafts.updateIfCurrent).not.toHaveBeenCalled();
    expect(records.get(draft.id)).toEqual(saved);
  });

  test('ignores photos of a question that is no longer asked', async () => {
    const { submit, records } = fixture({ ...draft, answers: { ...completeAnswers, oldPhotos: ['old-1'] },
      evidence: [{ id: 'old-1', fieldId: 'oldPhotos', phase: 'assessment' }] });
    await expect(submit(actor, command)).resolves.toMatchObject({ status: 'SUBMITTED' });
    expect(records.get(draft.id).submission).toMatchObject({ answers: completeAnswers, evidenceIds: ['photo-1'] });
  });

  test('blocks eligibility when a mandatory input outside the scored criteria is missing', async () => {
    const { submit } = fixture({ ...draft, answers: { bodyState: 'sound', odoPhotos: ['photo-1'] } });
    await expect(submit(actor, command)).resolves.toMatchObject({ missingFieldIds: ['mileage'], assessment: {
      status: NEEDS_INFORMATION, score: 1, completeness: 1, reasons: ['REQUIRED_FIELDS_UNVERIFIED'],
    } });
  });

  test('keeps a confirmed exclusion even with another mandatory input missing', async () => {
    const { submit } = fixture({ ...draft, answers: { bodyState: 'damaged', odoPhotos: ['photo-1'] } });
    await expect(submit(actor, command)).resolves.toMatchObject({ missingFieldIds: ['mileage'], assessment: {
      status: INELIGIBLE, excludedByCriterionIds: ['BODY'],
      reasons: ['EXCLUSION_CRITERION_FAILED', 'REQUIRED_FIELDS_UNVERIFIED'],
    } });
  });

  test('retains the submitted answers with null scores if the showroom scoring policy is missing', async () => {
    const { submit, scoring, records } = fixture();
    scoring.prepare.mockResolvedValueOnce(null);

    await expect(submit(actor, command)).resolves.toMatchObject({ assessment: {
      status: NEEDS_INFORMATION, score: null, completeness: null, reasons: ['SCORING_POLICY_UNAVAILABLE'],
    } });
    expect(records.get(draft.id).submission).toMatchObject({ answers: completeAnswers, policyVersion: null });
  });

  test('keeps a null score when no criterion can be scored', async () => {
    const { submit, scoring } = fixture({ ...draft, answers: { odoPhotos: ['photo-1'] } });
    scoring.prepare.mockResolvedValueOnce({ policy, results: {} });
    await expect(submit(actor, command)).resolves.toMatchObject({ assessment: {
      status: NEEDS_INFORMATION, score: null, completeness: 0,
      reasons: expect.arrayContaining(['NO_SCORED_CRITERIA']),
    } });
  });

  test.each([
    [null, 401, 'UNAUTHENTICATED'],
    [{ id: 'staff-1' }, 403, 'FORBIDDEN'],
  ])('rejects a caller without customer identity before reading the draft', async (caller, statusCode, code) => {
    const { submit, drafts, templates, evidence, scoring } = fixture();
    await expect(submit(caller, command)).rejects.toMatchObject({ statusCode, code });
    expect(drafts.findByOwner).not.toHaveBeenCalled();
    expect(templates.findRevision).not.toHaveBeenCalled();
    expect(evidence.belongsToDraft).not.toHaveBeenCalled();
    expect(scoring.prepare).not.toHaveBeenCalled();
  });

  test('returns the same error for an unknown draft and a draft outside the customer scope', async () => {
    const { submit, drafts, templates, scoring } = fixture();
    const error = { statusCode: 404, code: 'ASSESSMENT_DRAFT_NOT_FOUND', message: 'Không tìm thấy bản nháp.' };
    await expect(submit(actor, { ...command, draftId: 'missing' })).rejects.toMatchObject(error);
    drafts.findByOwner.mockResolvedValueOnce(draft);
    await expect(submit({ id: 'other-user', customerId: 'other-owner' }, command)).rejects.toMatchObject(error);
    expect(templates.findRevision).not.toHaveBeenCalled();
    expect(scoring.prepare).not.toHaveBeenCalled();
    expect(drafts.updateIfCurrent).not.toHaveBeenCalled();
  });

  test('does not change the draft if the revision is unconfirmed or no longer available', async () => {
    const { submit, drafts, templates, records } = fixture();
    await expect(submit(actor, { ...command, revision: 4 })).rejects.toMatchObject({ code: 'ASSESSMENT_REVISION_CONFLICT' });
    expect(templates.findRevision).not.toHaveBeenCalled();
    templates.findRevision.mockResolvedValueOnce(null);
    await expect(submit(actor, command)).rejects.toMatchObject({ code: 'ASSESSMENT_TEMPLATE_NOT_AVAILABLE' });
    expect(drafts.updateIfCurrent).not.toHaveBeenCalled();
    expect(records.get(draft.id)).toEqual(draft);
  });

  test.each([
    { mileage: '9000' },
    { bodyState: 'unknown-choice' },
    { odoPhotos: ['photo-1', 'photo-1'] },
    { unknown: 'value' },
  ])('rejects invalid saved answers before checking images or writing', async (patch) => {
    const invalid = { ...draft, answers: { ...completeAnswers, ...patch } };
    const { submit, evidence, drafts, scoring, records } = fixture(invalid);

    await expect(submit(actor, command)).rejects.toMatchObject({ statusCode: 422, code: 'VALIDATION_ERROR' });
    expect(evidence.belongsToDraft).not.toHaveBeenCalled();
    expect(scoring.prepare).not.toHaveBeenCalled();
    expect(drafts.updateIfCurrent).not.toHaveBeenCalled();
    expect(records.get(draft.id)).toEqual(invalid);
  });

  test('rechecks stored image ownership and preserves the draft if evidence is out of scope', async () => {
    const invalid = { ...draft, answers: { ...completeAnswers, odoPhotos: ['other-photo'] } };
    const { submit, drafts, scoring, records } = fixture(invalid);
    await expect(submit(actor, command)).rejects.toMatchObject({ statusCode: 404, code: 'ASSESSMENT_EVIDENCE_NOT_FOUND',
      message: 'Không tìm thấy bằng chứng phù hợp với hồ sơ.' });
    expect(scoring.prepare).not.toHaveBeenCalled();
    expect(drafts.updateIfCurrent).not.toHaveBeenCalled();
    expect(records.get(draft.id)).toEqual(invalid);
  });

  test.each([[], new Date(0), null].map(answers => [answers]))('rejects stored answers that are not a record', async (answers) => {
    const { submit, drafts } = fixture({ ...draft, answers });
    await expect(submit(actor, command)).rejects.toMatchObject({ statusCode: 422, code: 'VALIDATION_ERROR' });
    expect(drafts.updateIfCurrent).not.toHaveBeenCalled();
  });

  test('leaves the latest concurrent draft revision intact when conditional submission loses the race', async () => {
    const { submit, records, evidence } = fixture();
    const newer = { ...draft, version: 3, answers: { ...completeAnswers, mileage: 12000 } };
    evidence.belongsToDraft.mockImplementationOnce(async () => {
      records.set(draft.id, newer);
      return true;
    });
    await expect(submit(actor, command)).rejects.toMatchObject({ statusCode: 409, code: 'ASSESSMENT_DRAFT_CONFLICT' });
    expect(records.get(draft.id)).toEqual(newer);
  });

  test('does not submit a second snapshot for an already submitted draft', async () => {
    const { submit, drafts, records } = fixture();
    await submit(actor, command);
    const original = structuredClone(records.get(draft.id));
    await expect(submit(actor, command)).rejects.toMatchObject({ statusCode: 409, code: 'ASSESSMENT_DRAFT_LOCKED' });
    expect(drafts.updateIfCurrent).toHaveBeenCalledTimes(1);
    expect(records.get(draft.id)).toEqual(original);
  });
});

import { describe, expect, test } from '@jest/globals';
import { InspectionResult } from '../src/helpers/inspections/domain/criteria.js';
import {
  AssessmentVerification, PreliminaryAssessmentResult, scoreAssessment,
} from '../src/helpers/customer_cpo/domain/assessmentScore.js';

const { PASS, FAIL, NOT_CHECKABLE } = InspectionResult;
const { DECLARATION, EVIDENCE, IN_PERSON } = AssessmentVerification;
const { ELIGIBLE, INELIGIBLE, NEEDS_INFORMATION } = PreliminaryAssessmentResult;

const template = { templateKey: 'GASOLINE', revision: 3, criterionIds: ['BODY', 'ODO', 'DOCUMENTS', 'TEST_DRIVE'] };
const rule = (verification, maxPoints, options = {}) => ({
  verification, maxPoints, required: false, excludesOnFail: false, ...options,
});
const policy = {
  templateKey: 'GASOLINE', revision: 3, minimumScore: 0.75, minimumCompleteness: 2 / 3,
  criteria: {
    BODY: rule(DECLARATION, 3),
    ODO: rule(EVIDENCE, 1, { required: true }),
    DOCUMENTS: rule(DECLARATION, 2),
    TEST_DRIVE: rule(IN_PERSON),
  },
};

describe('Customer CPO preliminary assessment', () => {
  test('uses the distinct weighted denominators and lists in-person checks separately', () => {
    expect(scoreAssessment({ template, policy, results: {
      BODY: { outcome: PASS },
      ODO: { outcome: FAIL, evidenceVerified: true },
      DOCUMENTS: { outcome: NOT_CHECKABLE },
      TEST_DRIVE: { outcome: PASS },
    } })).toEqual({
      status: ELIGIBLE,
      score: 0.75,
      completeness: 2 / 3,
      missingCriterionIds: ['DOCUMENTS'],
      inPersonCriterionIds: ['TEST_DRIVE'],
      excludedByCriterionIds: [],
      reasons: [],
    });
  });

  test('blocks eligibility when required evidence is missing even if both thresholds pass', () => {
    expect(scoreAssessment({ template, policy, results: {
      BODY: { outcome: PASS }, ODO: { outcome: PASS }, DOCUMENTS: { outcome: PASS },
    } })).toMatchObject({
      status: NEEDS_INFORMATION,
      score: 1,
      completeness: 5 / 6,
      missingCriterionIds: ['ODO'],
      reasons: ['REQUIRED_CRITERIA_UNVERIFIED'],
    });
  });

  test('lists a mandatory on-site check separately and requires it before eligibility', () => {
    const mandatoryTestDrive = { ...policy, criteria: {
      ...policy.criteria, TEST_DRIVE: rule(IN_PERSON, undefined, { required: true }),
    } };
    expect(scoreAssessment({ template, policy: mandatoryTestDrive, results: {
      BODY: { outcome: PASS }, ODO: { outcome: PASS, evidenceVerified: true }, DOCUMENTS: { outcome: PASS },
      TEST_DRIVE: { outcome: PASS, evidenceVerified: true },
    } })).toMatchObject({
      status: NEEDS_INFORMATION, score: 1, completeness: 1,
      missingCriterionIds: [], inPersonCriterionIds: ['TEST_DRIVE'],
      reasons: ['REQUIRED_CRITERIA_UNVERIFIED'],
    });
  });

  test('takes a confirmed exclusion over a passing score', () => {
    const exclusionPolicy = { ...policy, criteria: {
      ...policy.criteria, ODO: rule(EVIDENCE, 1, { required: true, excludesOnFail: true }),
    } };
    expect(scoreAssessment({ template, policy: exclusionPolicy, results: {
      BODY: { outcome: PASS }, ODO: { outcome: FAIL, evidenceVerified: true }, DOCUMENTS: { outcome: PASS },
    } })).toMatchObject({
      status: INELIGIBLE, score: 5 / 6, completeness: 1,
      excludedByCriterionIds: ['ODO'], reasons: ['EXCLUSION_CRITERION_FAILED'],
    });
  });

  test('distinguishes missing coverage from a low score on a complete assessment', () => {
    expect(scoreAssessment({ template, policy, results: { ODO: { outcome: PASS, evidenceVerified: true } } }))
      .toMatchObject({ status: NEEDS_INFORMATION, score: 1, reasons: ['COMPLETENESS_BELOW_MINIMUM'] });
    expect(scoreAssessment({ template, policy, results: {
      BODY: { outcome: FAIL }, ODO: { outcome: PASS, evidenceVerified: true }, DOCUMENTS: { outcome: PASS },
    } })).toMatchObject({ status: INELIGIBLE, completeness: 1, reasons: ['SCORE_BELOW_MINIMUM'] });
  });

  test('returns null for score at zero coverage and for both ratios when all checks are on-site', () => {
    expect(scoreAssessment({ template, policy, results: { OTHER: { outcome: PASS } } })).toMatchObject({
      status: NEEDS_INFORMATION, score: null, completeness: 0,
    });
    expect(scoreAssessment({
      template: { ...template, criterionIds: ['TEST_DRIVE'] },
      policy: { ...policy, criteria: { TEST_DRIVE: rule(IN_PERSON) } },
    })).toMatchObject({
      status: NEEDS_INFORMATION, score: null, completeness: null,
      inPersonCriterionIds: ['TEST_DRIVE'], reasons: ['NO_SCORED_CRITERIA'],
    });
  });

  test.each([
    ['missing policy', undefined],
    ['another revision', { ...policy, revision: 4 }],
    ['another template', { ...policy, templateKey: 'ELECTRIC' }],
    ['missing threshold', { ...policy, minimumCompleteness: undefined }],
    ['incomplete criteria', { ...policy, criteria: { BODY: policy.criteria.BODY } }],
    ['invalid weight', { ...policy, criteria: { ...policy.criteria, BODY: rule(DECLARATION, 0) } }],
  ])('keeps eligibility pending for %s', (_name, scoringPolicy) => {
    expect(scoreAssessment({ template, policy: scoringPolicy })).toMatchObject({
      status: NEEDS_INFORMATION, score: null, completeness: null,
      reasons: ['SCORING_POLICY_UNAVAILABLE'],
    });
  });
});

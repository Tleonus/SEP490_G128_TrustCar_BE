import { InspectionResult } from '../../inspections/domain/criteria.js';

export const PreliminaryAssessmentResult = Object.freeze({
  ELIGIBLE: 'PRELIMINARY_ELIGIBLE',
  INELIGIBLE: 'PRELIMINARY_INELIGIBLE',
  NEEDS_INFORMATION: 'NEEDS_INFORMATION',
});

export const AssessmentVerification = Object.freeze({
  DECLARATION: 'DECLARATION',
  EVIDENCE: 'EVIDENCE',
  IN_PERSON: 'IN_PERSON',
});

const { PASS, FAIL } = InspectionResult;
const { EVIDENCE, IN_PERSON } = AssessmentVerification;
const { ELIGIBLE, INELIGIBLE, NEEDS_INFORMATION } = PreliminaryAssessmentResult;
const verificationMethods = new Set(Object.values(AssessmentVerification));

const isRatio = (value) => Number.isFinite(value) && value >= 0 && value <= 1;

function matchesScoringPolicy(template, policy) {
  const ids = template?.criterionIds;
  const rules = policy?.criteria;
  if (typeof template?.templateKey !== 'string' || !template.templateKey.trim() ||
      !Number.isSafeInteger(template.revision) || template.revision < 1 ||
      !Array.isArray(ids) || ids.length === 0 || new Set(ids).size !== ids.length ||
      policy?.templateKey !== template.templateKey || policy.revision !== template.revision ||
      !isRatio(policy.minimumScore) || !isRatio(policy.minimumCompleteness) ||
      !rules || Object.keys(rules).length !== ids.length) {
    return false;
  }

  return ids.every((id) => {
    if (typeof id !== 'string' || !id.trim() || !Object.hasOwn(rules, id)) return false;
    const rule = rules[id];
    return rule != null && verificationMethods.has(rule.verification) &&
      typeof rule.required === 'boolean' && typeof rule.excludesOnFail === 'boolean' &&
      (rule.verification === IN_PERSON || (Number.isFinite(rule.maxPoints) && rule.maxPoints > 0));
  });
}

function getScorableOutcome(result, verification) {
  if (verification === EVIDENCE && result?.evidenceVerified !== true) return null;
  const outcome = result?.outcome;
  return outcome === PASS || outcome === FAIL ? outcome : null;
}

/**
 * Score normalized criteria and outcomes for the same template revision. The
 * caller supplies verified evidence; only the showroom policy sets the rules.
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-003
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-004
 */
export function scoreAssessment({ template, policy, results = {} }) {
  const assessment = {
    status: NEEDS_INFORMATION,
    score: null,
    completeness: null,
    missingCriterionIds: [],
    inPersonCriterionIds: [],
    excludedByCriterionIds: [],
    reasons: [],
  };

  if (!matchesScoringPolicy(template, policy)) {
    assessment.reasons.push('SCORING_POLICY_UNAVAILABLE');
    return assessment;
  }

  let totalPoints = 0;
  let scoredPoints = 0;
  let earnedPoints = 0;
  let missingRequired = false;

  for (const id of template.criterionIds) {
    const { verification, required, excludesOnFail, maxPoints } = policy.criteria[id];
    if (verification === IN_PERSON) {
      assessment.inPersonCriterionIds.push(id);
      missingRequired ||= required;
      continue;
    }

    totalPoints += maxPoints;
    const result = results != null && Object.hasOwn(results, id) ? results[id] : null;
    const outcome = getScorableOutcome(result, verification);
    if (outcome === null) {
      assessment.missingCriterionIds.push(id);
      missingRequired ||= required;
      continue;
    }

    scoredPoints += maxPoints;
    if (outcome === PASS) earnedPoints += maxPoints;
    if (outcome === FAIL && excludesOnFail) assessment.excludedByCriterionIds.push(id);
  }

  if (!Number.isFinite(totalPoints)) {
    assessment.reasons.push('SCORING_POLICY_UNAVAILABLE');
  } else {
    if (totalPoints > 0) assessment.completeness = scoredPoints / totalPoints;
    if (scoredPoints > 0) assessment.score = earnedPoints / scoredPoints;
  }

  if (assessment.excludedByCriterionIds.length > 0) {
    assessment.status = INELIGIBLE;
    assessment.reasons.push('EXCLUSION_CRITERION_FAILED');
  }
  if (scoredPoints === 0) assessment.reasons.push('NO_SCORED_CRITERIA');
  if (missingRequired) assessment.reasons.push('REQUIRED_CRITERIA_UNVERIFIED');
  if (assessment.completeness !== null && assessment.completeness < policy.minimumCompleteness) {
    assessment.reasons.push('COMPLETENESS_BELOW_MINIMUM');
  }

  if (assessment.reasons.length === 0) {
    assessment.status = assessment.score >= policy.minimumScore ? ELIGIBLE : INELIGIBLE;
    if (assessment.status === INELIGIBLE) assessment.reasons.push('SCORE_BELOW_MINIMUM');
  }
  return assessment;
}

/**
 * @file helpers/sell_requests/domain/score.js
 * @description Scores of single parts, used by both appraisals. Staff give a whole number from 1
 * to 10; whether the part passes and the average always follow from it.
 */

export const ChecklistResult = Object.freeze({
  PASS: 'PASS',
  FAIL: 'FAIL',
  NEEDS_VISIT: 'NEEDS_VISIT',
});

export const SCORE_RANGE = Object.freeze({ min: 1, max: 10, pass: 5 });

const { PASS, FAIL, NEEDS_VISIT } = ChecklistResult;
export const isScore = value => Number.isSafeInteger(value) && value >= SCORE_RANGE.min && value <= SCORE_RANGE.max;

/**
 * Score and result of one part, both null while it is open; null when the input is not allowed.
 * Only "needs a visit" can be sent instead of a score.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-160
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-161
 */
export function judge({ score = null, result = null } = {}, { allowVisit = false } = {}) {
  if (score !== null) return isScore(score) && result === null ? { score, result: score >= SCORE_RANGE.pass ? PASS : FAIL } : null;
  if (result === null) return { score: null, result: null };
  return allowVisit && result === NEEDS_VISIT ? { score: null, result } : null;
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-163 */
export function scoreSummary(items) {
  const scores = items.map(({ score }) => score).filter(isScore);
  const total = scores.reduce((sum, score) => sum + score, 0);
  return {
    averageScore: scores.length > 0 ? Math.round((total * 10) / scores.length) / 10 : null,
    scoredCount: scores.length,
    needsVisitCount: items.filter(({ result }) => result === NEEDS_VISIT).length,
  };
}

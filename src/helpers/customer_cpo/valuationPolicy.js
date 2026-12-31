import { AssessmentVerification, PreliminaryAssessmentResult } from './domain/assessmentScore.js';
import { QuestionType, validateQuestionAnswer } from '../inspections/domain/formDefinition.js';
import { ValuationPriceKind } from './domain/valuationPricing.js';
import { isDiscountBps, MAX_CONDITION_CRITERIA } from './domain/conditionPricing.js';
import { InspectionResult } from '../inspections/domain/criteria.js';
import { withFormCatalog } from './domain/formCatalog.js';

const day = 86400000;
const fieldId = /^[A-Za-z0-9_-]{1,120}$/;
const allowedTemplateKeys = ['GASOLINE', 'ELECTRIC'];
const scoringModes = Object.values(AssessmentVerification);
const statuses = Object.values(PreliminaryAssessmentResult);
const text = value => typeof value === 'string' && value.trim().length > 0;
const ratio = value => Number.isFinite(value) && value >= 0 && value <= 1;
const id = value => typeof value === 'string' && fieldId.test(value) && !Object.hasOwn(Object.prototype, value);
const isRevision = value => Number.isSafeInteger(value) && value > 0;
const { SHOWROOM_LISTING, COMPLETED_SALE, MARKET_ASKING } = ValuationPriceKind;
const { EVIDENCE, IN_PERSON } = AssessmentVerification;

function fieldsAreValid(fields) {
  return Array.isArray(fields) && new Set(fields.map(field => field?.id)).size === fields.length &&
    Array.from(fields).every(field => id(field?.id) && text(field.label) && typeof field.required === 'boolean' &&
      validateQuestionAnswer(field, null) === null);
}

function validConditionPricing(config, criteria) {
  if (config === undefined) return true;
  if (!isDiscountBps(config?.maxDiscountBps) || !config.rules ||
      Array.isArray(config.rules) || typeof config.rules !== 'object') return false;
  const rules = Object.entries(config.rules);
  return rules.length > 0 && rules.length <= MAX_CONDITION_CRITERIA && rules.every(([criterion, rule]) => (
    Object.hasOwn(criteria, criterion) && isDiscountBps(rule?.failDiscountBps) &&
    rule.failDiscountBps <= config.maxDiscountBps &&
    (rule.allowDeclared === undefined || typeof rule.allowDeclared === 'boolean') &&
    (criteria[criterion]?.verification !== IN_PERSON || rule.failDiscountBps === 0)
  ));
}

function validatePolicy(policy) {
  if (!allowedTemplateKeys.includes(policy?.templateKey) || !isRevision(policy.revision) || !id(policy.version) ||
      !ratio(policy.minimumScore) || !ratio(policy.minimumCompleteness) || !fieldsAreValid(policy.fields) ||
      !fieldsAreValid(policy.valuationFields) || !Array.isArray(policy.allowedAssessmentStatuses) ||
      policy.allowedAssessmentStatuses.length === 0 || !policy.allowedAssessmentStatuses.every(status => statuses.includes(status)) ||
      !policy.criteria || Array.isArray(policy.criteria) || typeof policy.criteria !== 'object' ||
      !validConditionPricing(policy.conditionPricing, policy.criteria)) return false;

  const fields = new Map(policy.fields.map(field => [field.id, field]));
  const priceFields = new Map(policy.valuationFields.map(field => [field.id, field]));
  for (const [name, type] of [['make', QuestionType.TEXT], ['model', QuestionType.TEXT],
    ['year', QuestionType.NUMBER], ['mileage', QuestionType.NUMBER]]) {
    const field = priceFields.get(name) ?? fields.get(name);
    if (field?.type !== type || !field.required) return false;
  }
  for (const field of priceFields.values()) {
    if (field.reuseFrom !== undefined && (!id(field.reuseFrom) || fields.get(field.reuseFrom)?.type !== field.type)) return false;
  }

  const rules = Object.entries(policy.criteria);
  return rules.length > 0 && rules.every(([key, rule]) => {
    if (!id(key) || !scoringModes.includes(rule?.verification) || typeof rule.required !== 'boolean' ||
        typeof rule.excludesOnFail !== 'boolean') return false;
    if (rule.verification === IN_PERSON) return true;
    const question = fields.get(rule.answerField);
    const choices = question?.config?.options ?? [];
    return Number.isFinite(rule.maxPoints) && rule.maxPoints > 0 && question?.type === QuestionType.SINGLE_CHOICE &&
      choices.some(choice => choice.result === InspectionResult.PASS) &&
      choices.some(choice => choice.result === InspectionResult.FAIL) &&
      (rule.verification !== EVIDENCE || fields.get(rule.evidenceField)?.type === QuestionType.IMAGE);
  });
}

const FORM_HINTS = ['group', 'appliesTo', 'slot', 'part', 'about', 'guidance', 'illustration'];

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-035
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-122
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-128
 */
function publicField(field) {
  const { id: fieldId, label, type, required, config } = field;
  const settings = type === QuestionType.SINGLE_CHOICE
    ? { options: config.options.map(({ id: optionId, label: optionLabel }) => ({ id: optionId, label: optionLabel })) }
    : config;
  return { id: fieldId, label, type, required, config: settings,
    ...Object.fromEntries(FORM_HINTS.filter(hint => field[hint] !== undefined).map(hint => [hint, field[hint]])) };
}

const cmpText = value => typeof value === 'string' ? value.trim().toLowerCase() : '';

function matchesVehicle(vehicle, sample, pricing) {
  return cmpText(vehicle.make) === cmpText(sample.make) && cmpText(vehicle.model) === cmpText(sample.model) &&
    (!cmpText(vehicle.variant) || cmpText(vehicle.variant) === cmpText(sample.variant)) &&
    Number.isSafeInteger(sample.year) && Math.abs(vehicle.year - sample.year) <= pricing.yearRadius &&
    Number.isSafeInteger(sample.mileage) && sample.mileage >= 0 &&
    Math.abs(vehicle.mileage - sample.mileage) <= pricing.mileageToleranceKm;
}

function percentile(values, portion) {
  const index = (values.length - 1) * portion;
  const lower = Math.floor(index);
  return Math.round(values[lower] + (values[Math.ceil(index)] - values[lower]) * (index - lower));
}

function estimateRange(_vehicle, samples, pricing) {
  const values = samples.map(sample => sample.priceVnd).sort((a, b) => a - b);
  return { minVnd: percentile(values, pricing.lowerPercentile), maxVnd: percentile(values, pricing.upperPercentile) };
}

function validPricingConfig(pricing) {
  const positive = value => Number.isSafeInteger(value) && value > 0;
  const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
  return positive(pricing?.minimumSamples) && pricing.minimumSamples <= 1000 &&
    nonnegative(pricing?.minimumInternalSamples) &&
    pricing.minimumInternalSamples <= pricing.minimumSamples &&
    positive(pricing?.listingMaxAgeDays) && pricing.listingMaxAgeDays <= 3650 &&
    positive(pricing?.saleMaxAgeDays) && pricing.saleMaxAgeDays <= 3650 &&
    nonnegative(pricing?.yearRadius) && pricing.yearRadius <= 5 &&
    nonnegative(pricing?.mileageToleranceKm) && pricing.mileageToleranceKm <= 2000000 &&
    positive(pricing?.queryLimit) && pricing.queryLimit <= 1000 &&
    positive(pricing?.maxTimeMs) && pricing.maxTimeMs <= 5000 &&
    ratio(pricing?.lowerPercentile) && ratio(pricing?.upperPercentile) &&
    pricing.lowerPercentile < pricing.upperPercentile;
}

function validMarketConfig(market) {
  if (market === undefined) return true;
  if (!market || Array.isArray(market) || typeof market !== 'object' || typeof market.enabled !== 'boolean') return false;
  if (!market.enabled) return true;
  return Number.isSafeInteger(market.maxAgeDays) && market.maxAgeDays > 0 && market.maxAgeDays <= 365 &&
    Number.isSafeInteger(market.queryLimit) && market.queryLimit > 0 && market.queryLimit <= 50 &&
    Number.isSafeInteger(market.detailLimit) && market.detailLimit > 0 && market.detailLimit <= 5 &&
    (market.regionId === undefined || (Number.isSafeInteger(market.regionId) && market.regionId > 0));
}

function readPurchaseQuote(config) {
  if (config?.enabled !== true) return { enabled: false, policy: null };
  const { version, outsideCostsVnd, riskReserveVnd, targetProfitVnd, negotiationReserveVnd, rangeWidthVnd } = config;
  const amounts = [outsideCostsVnd, riskReserveVnd, targetProfitVnd, negotiationReserveVnd, rangeWidthVnd];
  if (!id(version) || !amounts.every(value => Number.isSafeInteger(value) && value >= 0) || targetProfitVnd === 0) {
    return { enabled: true, policy: null };
  }
  return { enabled: true, policy: {
    version, outsideCostsVnd, riskReserveVnd, targetProfitVnd, negotiationReserveVnd, rangeWidthVnd,
  } };
}

/**
 * Versioned server-side policy. Customer answers never set criterion outcomes or price bounds.
 * Photo and vehicle questions come from the shared catalogs, not from the configuration.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-034
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-122
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-042
 */
export function createValuationPolicy({ revisions, config }) {
  const configured = Array.isArray(config?.policies) ? config.policies.map(withFormCatalog) : [];
  if (!id(config?.pricingVersion) || configured.length === 0 || !configured.every(validatePolicy) || !validPricingConfig(config.pricing) || !validMarketConfig(config.market)) {
    throw new TypeError('Invalid customer valuation policy.');
  }
  const key = (templateKey, revision) => JSON.stringify([templateKey, revision]);
  const indexed = new Map(configured.map(policy => [key(policy.templateKey, policy.revision), policy]));
  if (indexed.size !== configured.length) throw new TypeError('Duplicate customer valuation policy.');

  function adapt(revision) {
    const policy = revision && indexed.get(key(revision.templateKey, revision.revision));
    if (!policy) return null;
    const criteria = new Map(revision.groups?.map(group => [group.key, group]) ?? []);
    if (criteria.size !== Object.keys(policy.criteria).length ||
        [...criteria].some(([criterion, group]) => !Object.hasOwn(policy.criteria, criterion) ||
          (group.required === true && !policy.criteria[criterion].required))) return null;
    return { ...revision, fields: policy.fields, criterionIds: [...criteria.keys()] };
  }

  function findPolicy(templateKey, revision) {
    return indexed.get(key(templateKey, revision));
  }

  function conditionPolicy(draft) {
    const policy = findPolicy(draft.templateKey, draft.revision);
    return policy?.conditionPricing && draft.submission?.policyVersion === policy.version ? policy : null;
  }

  const templates = {
    async findCurrent(templateKey) { return adapt(await revisions.findCurrent(templateKey)); },
    async findRevision(templateKey, revision) { return adapt(await revisions.findRevision(templateKey, revision)); },
  };
  const policies = {
    async findApprovedForRevision(templateKey, revision) {
      const policy = findPolicy(templateKey, revision);
      return policy ? { templateKey, revision, allowedAssessmentStatuses: policy.allowedAssessmentStatuses,
        fields: policy.valuationFields } : null;
    },
  };
  function resolveCriterion(policy, criterion, answers, verifiedEvidenceIds) {
    const rule = policy.criteria[criterion];
    const question = policy.fields.find(field => field.id === rule.answerField);
    const outcome = question?.config?.options?.find(option => option.id === answers[rule.answerField])?.result;
    const evidence = answers[rule.evidenceField];
    const evidenceVerified = Array.isArray(evidence) && evidence.length > 0 &&
      evidence.every(value => verifiedEvidenceIds.includes(value));
    return { outcome, evidenceVerified };
  }

  const scoring = {
    async prepare({ template, answers, verifiedEvidenceIds }) {
      const policy = findPolicy(template.templateKey, template.revision);
      if (!policy) return null;
      const results = Object.fromEntries(template.criterionIds.map(criterion => (
        [criterion, resolveCriterion(policy, criterion, answers, verifiedEvidenceIds)]
      )));
      return { policy, results };
    },
  };

  return {
    templates, policies, scoring, purchaseQuote: readPurchaseQuote(config.purchaseQuote),
    canPriceCondition: draft => conditionPolicy(draft) !== null,
    templateView(template) {
      const policy = findPolicy(template.templateKey, template.revision);
      return { templateKey: template.templateKey, revision: template.revision, fields: template.fields.filter(field => !field.retired).map(publicField),
        criteria: template.groups.map(({ key: criterion, label }) => ({
          id: criterion, label, onsite: policy.criteria[criterion].verification === IN_PERSON,
        })) };
    },
    publicFields: fields => fields.map(publicField),
    async prepareVehicle(draft, answers) {
      const policy = conditionPolicy(draft);
      if (!policy) return null;
      const values = { ...draft.submission.answers, ...answers };
      // Eligibility already resolves reused answers. An absent field on the
      // valuation form means the optional answer was left blank or cleared.
      for (const field of policy.valuationFields) {
        if (!Object.hasOwn(answers, field.id)) delete values[field.id];
      }
      const { make, model, variant, year, mileage } = values;
      if (!text(make) || !text(model) || make.length > 60 || model.length > 100 ||
          !Number.isSafeInteger(year) || year < 1900 || year > new Date().getUTCFullYear() + 1 ||
          !Number.isSafeInteger(mileage) || mileage < 0 || (variant != null && (!text(variant) || variant.length > 100))) return null;
      const template = await templates.findRevision(draft.templateKey, draft.revision);
      if (!template) return null;
      const labels = new Map(template.groups.map(group => [group.key, group.label]));
      const submittedEvidenceIds = new Set(draft.submission.evidenceIds ?? []);
      const evidenceByField = new Map();
      for (const item of draft.evidence ?? []) {
        if (item?.phase !== 'assessment' || !submittedEvidenceIds.has(item.id)) continue;
        const ids = evidenceByField.get(item.fieldId) ?? [];
        ids.push(item.id);
        evidenceByField.set(item.fieldId, ids);
      }
      const { maxDiscountBps, rules } = policy.conditionPricing;
      const criteria = Object.entries(rules).map(([criterionId, rule]) => {
        const { verification, evidenceField } = policy.criteria[criterionId];
        const { outcome, evidenceVerified } = resolveCriterion(policy, criterionId,
          draft.submission.answers, evidenceByField.get(evidenceField) ?? []);
        const assessed = verification !== IN_PERSON && (verification !== EVIDENCE || evidenceVerified) &&
          (outcome === InspectionResult.PASS || outcome === InspectionResult.FAIL);
        const canDiscount = assessed && (verification === EVIDENCE || rule.allowDeclared === true);
        return {
          criterionId,
          label: labels.get(criterionId),
          verification,
          outcome: assessed ? outcome : 'UNVERIFIED',
          discountBps: canDiscount && outcome === InspectionResult.FAIL ? rule.failDiscountBps : 0,
        };
      });
      if (criteria.some(criterion => !text(criterion.label))) return null;
      return {
        vehicle: { make, model, variant, year, mileage }, policyVersion: config.pricingVersion,
        condition: { maxDiscountBps, criteria },
      };
    },
    pricing: {
      version: config.pricingVersion,
      minimumSamples: config.pricing.minimumSamples,
      minimumInternalSamples: config.pricing.minimumInternalSamples,
      listingMaxAgeMs: config.pricing.listingMaxAgeDays * day,
      saleMaxAgeMs: config.pricing.saleMaxAgeDays * day,
      queryLimit: config.pricing.queryLimit,
      maxTimeMS: config.pricing.maxTimeMs,
      matchesVehicle: (vehicle, sample) => matchesVehicle(vehicle, sample, config.pricing),
      estimateRange: (vehicle, samples) => estimateRange(vehicle, samples, config.pricing),
      sources: [
        { id: 'showroom-inventory', kind: SHOWROOM_LISTING, maxAgeMs: config.pricing.listingMaxAgeDays * day },
        { id: 'showroom-sales', kind: COMPLETED_SALE, maxAgeMs: config.pricing.saleMaxAgeDays * day },
        ...(config.market?.enabled ? [{ id: 'reefapi-chotot', kind: MARKET_ASKING,
          maxAgeMs: config.market.maxAgeDays * day }] : []),
      ],
      market: config.market?.enabled ? {
        maxAgeMs: config.market.maxAgeDays * day,
        queryLimit: config.market.queryLimit,
        detailLimit: config.market.detailLimit,
        ...(config.market.regionId ? { regionId: config.market.regionId } : {}),
      } : null,
    },
  };
}

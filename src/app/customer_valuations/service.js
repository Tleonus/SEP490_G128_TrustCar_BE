/**
 * @file customer_valuations/service.js
 * @description Composes the customer vehicle valuation application from its use cases and adapters.
 */

import mongoose from 'mongoose';
import Car from '../cars/model.js';
import SaleRecord from '../../models/sale-record.model.js';
import { createFormTemplateRepository } from '../../repositories/inspections/formTemplateRepository.js';
import { createCloudinaryValuationMedia, createValuationEvidence } from '../../helpers/customer_cpo/valuationEvidence.js';
import { createInternalPriceRepository } from '../../repositories/customer_cpo/internalPriceRepository.js';
import { createVehicleOptionsRepository } from '../../repositories/customer_cpo/vehicleOptionsRepository.js';
import { createOllamaValuationAnalysis } from '../../helpers/customer_cpo/ollamaValuationAnalysis.js';
import { createConfiguredGeminiValuationAnalysis } from '../../helpers/customer_cpo/geminiValuationAnalysis.js';
import { createReefApiMarketPriceRepository } from '../../helpers/customer_cpo/reefApiMarketPriceRepository.js';
import { createValuationPersistence } from '../../repositories/customer_cpo/valuationPersistence.js';
import { createValuationPolicy } from '../../helpers/customer_cpo/valuationPolicy.js';
import { photoConfigProblems } from '../../helpers/customer_cpo/domain/photoCatalog.js';
import { CustomerPriceType } from '../../helpers/customer_cpo/domain/purchaseQuote.js';
import { createCheckValuationEligibility } from '../../helpers/customer_cpo/usecases/checkValuationEligibility.js';
import { createAssessmentHistory } from '../../helpers/customer_cpo/usecases/assessmentHistory.js';
import { createEstimateSalePrice } from '../../helpers/customer_cpo/usecases/estimateSalePrice.js';
import { createSaveAssessmentDraft } from '../../helpers/customer_cpo/usecases/saveAssessmentDraft.js';
import { withoutPrice } from '../../helpers/customer_cpo/usecases/valuationResultView.js';
import { createSubmitAssessment } from '../../helpers/customer_cpo/usecases/submitAssessment.js';
import { cloudinary } from '../../config/cloudinary.js';
import { createSellRequestRepository } from '../../repositories/sell_requests/sellRequestRepository.js';
import { SELL_REQUEST_COLLECTION } from '../../migrations/sellRequestIndexes.js';

const assessmentNotFound = () => Object.assign(new Error('Assessment not found.'), {
  code: 'ASSESSMENT_NOT_FOUND', statusCode: 404,
});

function jsonConfig(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function safePositiveInteger(value, fallback, max) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= max ? parsed : fallback;
}

/** Compose live adapters around the approved use cases; tests inject fixture ports. */
export function createCustomerValuationApplication({
  assessments, valuationAttempts, revisions, cars, sales, media, policyConfig, analysis,
  marketPrices, openRequests = async () => [], now = Date.now, makeId,
}) {
  if (![assessments, valuationAttempts, revisions, cars, sales, media].every(Boolean) || !policyConfig) return null;

  let persistence;
  let policy;
  try {
    persistence = createValuationPersistence({ assessments, valuationAttempts, ...(makeId ? { makeId } : {}) });
    policy = createValuationPolicy({ revisions, config: policyConfig });
  } catch {
    return null;
  }

  const evidence = createValuationEvidence({
    assessments, drafts: persistence.drafts, templates: policy.templates, policies: policy.policies, media,
    ...(makeId ? { makeId } : {}),
  });
  const save = createSaveAssessmentDraft({ templates: policy.templates, drafts: persistence.drafts, evidence });
  const history = createAssessmentHistory({ ...persistence, openRequests });
  const submit = createSubmitAssessment({
    templates: policy.templates, drafts: persistence.drafts, evidence, scoring: policy.scoring,
    now: () => new Date(now()),
  });
  const check = createCheckValuationEligibility({ drafts: persistence.drafts, policies: policy.policies, evidence });
  const vehicleOptions = createVehicleOptionsRepository({ cars });
  const internalPrices = createInternalPriceRepository({ cars, sales });
  const configuredMarketPrices = marketPrices ?? (policy.pricing.market && process.env.TRUSTCAR_CPO_REEFAPI_API_KEY?.trim()
    ? createReefApiMarketPriceRepository({
      apiKey: process.env.TRUSTCAR_CPO_REEFAPI_API_KEY.trim(),
      timeoutMs: safePositiveInteger(process.env.TRUSTCAR_CPO_REEFAPI_TIMEOUT_MS, 5000, 30000),
      queryLimit: policy.pricing.market.queryLimit,
      detailLimit: policy.pricing.market.detailLimit,
      ...(policy.pricing.market.regionId ? { regionId: policy.pricing.market.regionId } : {}),
    })
    : null);
  const prices = {
    async load({ vehicle, policyVersion, asOf }) {
      if (policyVersion !== policy.pricing.version) return { restartRequired: true };
      const internalSamples = await internalPrices.readComparables({
        vehicle, asOf, listingMaxAgeMs: policy.pricing.listingMaxAgeMs,
        saleMaxAgeMs: policy.pricing.saleMaxAgeMs, yearRadius: policyConfig.pricing.yearRadius,
        limit: policy.pricing.queryLimit, maxTimeMS: policy.pricing.maxTimeMS,
      });
      let marketSamples = [];
      let marketStatus = policy.pricing.market ? 'UNCONFIGURED' : 'DISABLED';
      if (configuredMarketPrices && policy.pricing.market) {
        try {
          marketSamples = await configuredMarketPrices.readComparables({
            vehicle, asOf, maxAgeMs: policy.pricing.market.maxAgeMs,
          });
          marketStatus = 'AVAILABLE';
        } catch {
          marketStatus = 'UNAVAILABLE';
        }
      }
      return { policy: policy.pricing, samples: [...internalSamples, ...marketSamples], marketStatus };
    },
  };
  const estimate = createEstimateSalePrice({
    drafts: persistence.drafts, checkValuationEligibility: check,
    prepareInputs: async ({ assessmentId, ownerId, answers }) => {
      const draft = await persistence.drafts.findByOwner(assessmentId, ownerId);
      return draft ? policy.prepareVehicle(draft, answers) : null;
    },
    prices, analysis, attempts: persistence.attempts, now, requireCondition: true,
    purchaseQuotePolicy: policy.purchaseQuote.policy,
  });

  return {
    async getTemplate(_actor, templateKey) {
      const template = await policy.templates.findCurrent(templateKey);
      if (!template) throw Object.assign(new Error('Customer assessment template is not configured.'), {
        code: 'ASSESSMENT_TEMPLATE_NOT_AVAILABLE', statusCode: 409,
      });
      return policy.templateView(template);
    },
    listVehicleOptions: () => vehicleOptions.list(),
    save,
    listAssessments: history.list,
    getLatestValuation: async (actor, assessmentId) => withoutPrice(await history.latestValuation(actor, assessmentId)),
    async getAssessment(actor, id) {
      const record = await persistence.drafts.findByOwner(id, actor.customerId);
      if (!record || record.id !== id || record.ownerId !== actor.customerId) throw assessmentNotFound();
      return {
        id: record.id, status: record.status, templateKey: record.templateKey, revision: record.revision,
        version: record.version, answers: record.answers ?? {}, submittedAt: record.submittedAt ?? null,
        submission: record.submission ?? null,
        openRequest: record.status === 'SUBMITTED' ? await history.openRequestOf(actor, id) : null,
        evidence: (record.evidence ?? []).map(({ id: evidenceId, fieldId, phase }) => ({
          id: evidenceId, fieldId, phase,
        })),
      };
    },
    async requireOwner(actor, id) {
      const record = await persistence.drafts.findByOwner(id, actor.customerId);
      if (!record || record.id !== id || record.ownerId !== actor.customerId) throw assessmentNotFound();
      return record;
    },
    async uploadEvidence(actor, id, fieldId, file) {
      return evidence.upload({ assessmentId: id, ownerId: actor.customerId, fieldId, file });
    },
    async removeEvidence(actor, id, evidenceId) {
      return evidence.remove({ assessmentId: id, ownerId: actor.customerId, evidenceId });
    },
    async readEvidence(actor, id, evidenceId, size) {
      return evidence.read({ assessmentId: id, ownerId: actor.customerId, evidenceId, size });
    },
    submit: (actor, command) => submit(actor, command),
    async getValuationForm(actor, assessmentId) {
      const eligibility = await check(actor, { assessmentId });
      const record = await persistence.drafts.findByOwner(assessmentId, actor.customerId);
      if (!record || record.id !== assessmentId || record.ownerId !== actor.customerId) throw assessmentNotFound();
      const approved = await policy.policies.findApprovedForRevision(record.templateKey, record.revision);
      if (!approved || (record.status === 'SUBMITTED' && !policy.canPriceCondition(record))) {
        return { status: 'BLOCKED', reason: 'VALUATION_POLICY_UNAVAILABLE', fields: [], answers: {}, missingFieldIds: [] };
      }
      return {
        status: eligibility.eligible ? 'READY' : 'BLOCKED',
        reason: eligibility.reason ?? null,
        ...(policy.purchaseQuote.enabled ? { priceType: CustomerPriceType.PURCHASE_REFERENCE } : {}),
        fields: policy.publicFields(approved.fields),
        answers: eligibility.answers ?? {},
        missingFieldIds: eligibility.missingFieldIds ?? [],
      };
    },
    estimate: async (actor, command) => withoutPrice(await estimate(actor, command)),
  };
}

let runtimeApplication = null;
let photoConfigReported = false;

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-043 */
function reportPhotoConfig(config) {
  if (photoConfigReported) return;
  photoConfigReported = true;
  for (const problem of photoConfigProblems(config)) console.error(`Cấu hình ảnh định giá sai. ${problem}`);
}

function getRuntimeAnalysis(env) {
  const provider = env.TRUSTCAR_CPO_AI_PROVIDER?.trim().toLowerCase() || 'ollama';
  if (provider === 'gemini') return createConfiguredGeminiValuationAnalysis(env);
  if (provider !== 'ollama') return null;
  const model = env.TRUSTCAR_CPO_OLLAMA_MODEL?.trim();
  if (!model) return null;
  return createOllamaValuationAnalysis({
    model,
    timeoutMs: safePositiveInteger(env.TRUSTCAR_CPO_OLLAMA_TIMEOUT_MS, 8000, 120000),
    maxOutputTokens: safePositiveInteger(env.TRUSTCAR_CPO_OLLAMA_MAX_OUTPUT_TOKENS, 128, 1024),
  });
}

export function getRuntimeApplication() {
  if (runtimeApplication) return runtimeApplication;
  const db = mongoose.connection.db;
  const config = jsonConfig(process.env.TRUSTCAR_CPO_VALUATION_POLICY_JSON);
  if (mongoose.connection.readyState !== 1 || !db || !config) return null;

  const analysis = getRuntimeAnalysis(process.env);
  const application = createCustomerValuationApplication({
    assessments: db.collection('customer_vehicle_assessments'),
    valuationAttempts: db.collection('customer_vehicle_valuation_attempts'),
    revisions: createFormTemplateRepository(), cars: Car, sales: SaleRecord,
    media: createCloudinaryValuationMedia({ cloudinary, timeoutMs: 15000 }),
    policyConfig: config, analysis,
    openRequests: createSellRequestRepository({ requests: db.collection(SELL_REQUEST_COLLECTION) }).findOpenByAssessments,
  });
  if (!application) reportPhotoConfig(config);
  runtimeApplication = application;
  return runtimeApplication;
}

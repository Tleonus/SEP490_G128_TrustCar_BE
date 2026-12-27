/**
 * @file customer_sell_requests/service.js
 * @description Composes the customer's sell-request application from its use cases and the
 * MongoDB adapters.
 */

import mongoose from 'mongoose';
import { createFormTemplateRepository } from '../../repositories/inspections/formTemplateRepository.js';
import { createValuationPersistence } from '../../repositories/customer_cpo/valuationPersistence.js';
import { createSellRequestRepository } from '../../repositories/sell_requests/sellRequestRepository.js';
import { createSubmitSellRequest } from '../../helpers/customer_cpo/usecases/submitSellRequest.js';
import { createValuationPolicy } from '../../helpers/customer_cpo/valuationPolicy.js';
import { createCustomerSellRequestActions } from '../../helpers/sell_requests/usecases/customerActions.js';
import { sellRequestError } from '../../helpers/sell_requests/domain/status.js';
import { SELL_REQUEST_COLLECTION } from '../../migrations/sellRequestIndexes.js';
import { getBaseSettings } from '../base_settings/service.js';

export function createCustomerSellRequestApplication({
  sellRequests, drafts, valuations, templates, businessHours, now = Date.now,
}) {
  return {
    submit: createSubmitSellRequest({ drafts, valuations, templates, sellRequests, now }),
    ...createCustomerSellRequestActions({ sellRequests, businessHours, now }),
  };
}

let repository = null;

/** Shared with the staff API. Refuses to work until the unique indexes exist. */
export async function getRuntimeRepository() {
  const { db, readyState } = mongoose.connection;
  if (readyState !== 1 || !db) throw sellRequestError('SELL_REQUEST_UNAVAILABLE');
  repository ??= createSellRequestRepository({ requests: db.collection(SELL_REQUEST_COLLECTION) });
  await repository.assertReady();
  return repository;
}

/** Reads the labels of the exact form revision the customer filled in. */
const runtimeTemplates = {
  async describe(templateKey, revision) {
    const policy = createValuationPolicy({
      revisions: createFormTemplateRepository(), config: JSON.parse(process.env.TRUSTCAR_CPO_VALUATION_POLICY_JSON),
    });
    const template = await policy.templates.findRevision(templateKey, revision);
    if (!template) return null;
    const view = policy.templateView(template);
    // Photos added at the valuation step belong to fields that are not on the assessment form.
    const known = new Set(view.fields.map(({ id }) => id));
    const pricing = await policy.policies.findApprovedForRevision(templateKey, revision);
    return { ...view, fields: [...view.fields, ...(pricing?.fields ?? []).filter(({ id }) => !known.has(id))] };
  },
};

export async function getRuntimeApplication() {
  const sellRequests = await getRuntimeRepository();
  const { db } = mongoose.connection;
  const { drafts, attempts } = createValuationPersistence({
    assessments: db.collection('customer_vehicle_assessments'),
    valuationAttempts: db.collection('customer_vehicle_valuation_attempts'),
  });
  return createCustomerSellRequestApplication({
    sellRequests, drafts, valuations: attempts, templates: runtimeTemplates,
    businessHours: async () => (await getBaseSettings()).businessHours,
  });
}

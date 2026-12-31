/**
 * @file customer_sell_requests/service.js
 * @description Composes the customer's sell-request application from its use cases and the
 * MongoDB adapters.
 */

import mongoose from 'mongoose';
import { cloudinary } from '../../config/cloudinary.js';
import { createFormTemplateRepository } from '../../repositories/inspections/formTemplateRepository.js';
import { createValuationPersistence } from '../../repositories/customer_cpo/valuationPersistence.js';
import { createSellRequestRepository } from '../../repositories/sell_requests/sellRequestRepository.js';
import { createSubmitSellRequest } from '../../helpers/customer_cpo/usecases/submitSellRequest.js';
import { createValuationPolicy } from '../../helpers/customer_cpo/valuationPolicy.js';
import { createCloudinaryValuationMedia } from '../../helpers/customer_cpo/valuationEvidence.js';
import { findCustomerContact } from '../../helpers/appointments/appointmentQueries.js';
import { createSellRequestNotifier } from '../../helpers/sell_requests/sellRequestMail.js';
import { createCustomerSellRequestActions } from '../../helpers/sell_requests/usecases/customerActions.js';
import { sellRequestError } from '../../helpers/sell_requests/domain/status.js';
import { findPurchaseRequests } from '../../repositories/purchase_requests/runtimePurchaseRequests.js';
import { SELL_REQUEST_COLLECTION } from '../../migrations/sellRequestIndexes.js';
import { getBaseSettings } from '../base_settings/service.js';

export function createCustomerSellRequestApplication({
  sellRequests, drafts, valuations, templates, businessHours, assessmentMedia, inspectionMedia, handoverMedia, notify, purchaseRequests,
  now = Date.now,
}) {
  return {
    submit: createSubmitSellRequest({ drafts, valuations, templates, sellRequests, businessHours, now }),
    ...createCustomerSellRequestActions({
      sellRequests, drafts, valuations, templates, assessmentMedia, businessHours, inspectionMedia, handoverMedia, notify, purchaseRequests, now,
    }),
  };
}

/** Photos the customer sends with the assessment. */
const assessmentMedia = createCloudinaryValuationMedia({ cloudinary, timeoutMs: 15000 });
/** Photos of the second appraisal; both APIs read them, only staff write them. */
export const inspectionMedia = createCloudinaryValuationMedia({
  cloudinary, timeoutMs: 15000, folder: 'trustcar/sell-request-inspections',
});
/** Scans of signed contracts, apart from the photos the customer may see. */
export const contractMedia = createCloudinaryValuationMedia({
  cloudinary, timeoutMs: 15000, folder: 'trustcar/sell-request-contracts',
});
/** Photos of the car at the handover; the customer sees them once the record is approved. */
export const handoverMedia = createCloudinaryValuationMedia({
  cloudinary, timeoutMs: 15000, folder: 'trustcar/sell-request-handovers',
});
/** Scans of signed handover records, which the customer API never reads. */
export const handoverPageMedia = createCloudinaryValuationMedia({
  cloudinary, timeoutMs: 15000, folder: 'trustcar/sell-request-handover-pages',
});
export const notifier = createSellRequestNotifier({ findContact: findCustomerContact });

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
    return template && policy.templateView(template);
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
    sellRequests, drafts, valuations: attempts, templates: runtimeTemplates, assessmentMedia, inspectionMedia, handoverMedia, notify: notifier.notify,
    purchaseRequests: findPurchaseRequests, businessHours: async () => (await getBaseSettings()).businessHours,
  });
}

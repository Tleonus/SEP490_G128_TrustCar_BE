import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import Car from '../models/Car.js';
import SaleRecord from '../models/sale-record.model.js';
import { verifyToken } from '../middlewares/authMiddleware.js';
import { createInternalPriceRepository } from '../infra/customer-cpo/internalPriceRepository.js';
import { createPurchaseProposalPolicy } from '../infra/customer-cpo/purchaseProposalPolicy.js';
import { createPurchaseProposalRepository } from '../infra/customer-cpo/purchaseProposalRepository.js';
import { createReefApiMarketPriceRepository } from '../infra/customer-cpo/reefApiMarketPriceRepository.js';
import { createValuationPolicy } from '../infra/customer-cpo/valuationPolicy.js';
import { createComputePurchaseProposal } from '../usecase/customer-cpo/computePurchaseProposal.js';
import { createPurchaseProposalRouter } from '../interface/customer-cpo/purchaseProposalRouter.js';
import { Permissions } from '../constants/appConstants.js';

const unavailablePolicy = { findCurrent: async () => null };
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function createPrices({ cars, sales, valuationConfig, marketPrices }) {
  let pricing;
  try {
    ({ pricing } = createValuationPolicy({ config: valuationConfig }));
  } catch {
    return { load: async () => null };
  }
  const internal = createInternalPriceRepository({ cars, sales });
  const market = pricing.market;
  return {
    async load({ vehicle, policyVersion, asOf }) {
      if (policyVersion !== pricing.version) return null;
      const samples = await internal.readComparables({
        vehicle, asOf, listingMaxAgeMs: pricing.listingMaxAgeMs, saleMaxAgeMs: pricing.saleMaxAgeMs,
        yearRadius: valuationConfig.pricing.yearRadius, limit: pricing.queryLimit, maxTimeMS: pricing.maxTimeMS,
      });
      const listings = market && marketPrices
        ? await marketPrices.readComparables({ vehicle, asOf, maxAgeMs: market.maxAgeMs }).catch(() => [])
        : [];
      return { policy: pricing, samples: [...samples, ...listings] };
    },
  };
}

export function createCustomerPurchaseApplication({ collection, cars, sales, valuationConfig, purchaseConfig, marketPrices, now }) {
  let policies;
  try {
    policies = createPurchaseProposalPolicy({ config: purchaseConfig });
  } catch {
    policies = unavailablePolicy;
  }
  const prices = createPrices({ cars, sales, valuationConfig, marketPrices });
  const proposals = createPurchaseProposalRepository({ proposals: collection });
  const compute = createComputePurchaseProposal({ policies, prices, proposals, now });

  return async (actor, command) => {
    if (Array.isArray(actor?.permissions) && actor.permissions.includes(Permissions.CUSTOMER_CPO_PURCHASE_PROPOSAL) &&
        typeof actor.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(actor.id)) {
      const { requestId, vehicle, outsideCosts, customerDesiredPriceVnd } = command;
      // Match T012's persisted key and input format. The router constructs the
      // normalized command so JSON field order from callers cannot affect replay.
      const _id = hash([actor.id, requestId]);
      const saved = await collection.findOne({ _id, actorId: actor.id, requestId });
      if (saved) {
        if (saved.inputHash !== hash({ vehicle, outsideCosts, customerDesiredPriceVnd })) {
          throw Object.assign(new Error('Purchase proposal request reference conflict.'), {
            code: 'PURCHASE_PROPOSAL_REFERENCE_CONFLICT', statusCode: 409,
          });
        }
        return { ...saved, id: _id };
      }
    }
    return compute(actor, command);
  };
}

function readConfig(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function configureMarket(config) {
  const apiKey = process.env.TRUSTCAR_CPO_REEFAPI_API_KEY?.trim();
  if (config?.enabled !== true || !apiKey) return null;
  const timeout = Number(process.env.TRUSTCAR_CPO_REEFAPI_TIMEOUT_MS);
  const timeoutMs = Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 30000 ? timeout : 5000;
  try {
    return createReefApiMarketPriceRepository({
      apiKey, timeoutMs, queryLimit: config.queryLimit, detailLimit: config.detailLimit, regionId: config.regionId,
    });
  } catch {
    return null;
  }
}

let connectedDb;
let runtimeApplication;

function getRuntimeApplication() {
  const db = mongoose.connection.db;
  if (mongoose.connection.readyState !== 1 || !db) return null;
  if (db !== connectedDb) {
    const valuationConfig = readConfig(process.env.TRUSTCAR_CPO_VALUATION_POLICY_JSON);
    runtimeApplication = createCustomerPurchaseApplication({
      collection: db.collection('customer_cpo_purchase_proposals'), cars: Car, sales: SaleRecord,
      valuationConfig, purchaseConfig: readConfig(process.env.TRUSTCAR_CPO_PURCHASE_POLICY_JSON),
      marketPrices: configureMarket(valuationConfig?.market),
    });
    connectedDb = db;
  }
  return runtimeApplication;
}

export default createPurchaseProposalRouter({ auth: verifyToken, getApplication: getRuntimeApplication });

import { ValuationPriceKind } from '../../domain/customer-cpo/valuationPricing.js';

const SEARCH_URL = 'https://api.reefapi.com/chotot/v1/search';
const DETAIL_URL = 'https://api.reefapi.com/chotot/v1/detail';
const SOURCE = 'reefapi-chotot';
const CAR_CATEGORY_ID = 2010;
const day = 86400000;
const isPositiveInteger = value => Number.isSafeInteger(value) && value > 0;
const isText = value => typeof value === 'string' && value.trim().length > 0;

function normalized(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
}

function modelIdentity(make, model) {
  const brand = normalized(make);
  const line = normalized(model);
  return brand && line.startsWith(`${brand} `) ? line.slice(brand.length + 1) : line;
}

function containsTerms(text, expected) {
  const haystack = new Set(normalized(text).split(' ').filter(Boolean));
  const terms = normalized(expected).split(' ').filter(Boolean);
  return terms.length > 0 && terms.every(term => haystack.has(term));
}

function searchKeywords({ make, model, variant }) {
  const modelText = normalized(model);
  const makeText = normalized(make);
  const variantText = normalized(variant);
  const includesMake = modelText === makeText || modelText.startsWith(`${makeText} `);
  const includesVariant = modelText === variantText || modelText.endsWith(` ${variantText}`);
  return [includesMake ? null : make, model, includesVariant ? null : variant].filter(Boolean).join(' ').trim();
}

function attributeValue(listing, field) {
  const aliases = {
    year: ['year', 'production_year', 'car_year', 'registration_year'],
    mileage: ['mileage', 'mileage_km', 'odo', 'odometer'],
    make: ['make', 'brand', 'car_make'],
    model: ['model', 'car_model'],
    variant: ['variant', 'trim', 'version', 'car_variant'],
  }[field];
  for (const alias of aliases) {
    if (listing?.[alias] != null) return listing[alias];
  }
  const attributes = Array.isArray(listing?.attributes) ? listing.attributes : [];
  const matcher = {
    year: /year|nam|doi xe/,
    mileage: /mileage|odo|odometer|so km|da di|km da/,
    make: /make|brand|hang xe|thuong hieu/,
    model: /model|dong xe|mau xe/,
    variant: /variant|trim|version|phien ban/,
  }[field];
  const attribute = attributes.find(item => matcher.test(normalized(`${item?.id ?? ''} ${item?.label ?? ''}`)));
  return attribute?.value;
}

function integerValue(value) {
  if (Number.isSafeInteger(value)) return value;
  if (typeof value !== 'string') return null;
  const digits = value.replace(/[^0-9]/g, '');
  if (!digits) return null;
  const parsed = Number(digits);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function unwrapDetail(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const candidate = data.listing ?? data.ad ?? data;
  return candidate && typeof candidate === 'object' && !Array.isArray(candidate) ? candidate : null;
}

function isFullVehicleAskingPrice(listing) {
  const adType = String(listing?.ad_type ?? '').toLowerCase();
  const category = Number(listing?.category_id);
  const text = normalized(`${listing?.title ?? ''} ${listing?.description ?? ''}`);
  const likelyPartialPrice = /gia tra gop|tra truoc|dat coc|tien coc|gop hang thang|monthly payment/.test(text);
  return listing?.price_valid === true && listing?.currency === 'VND' &&
    isPositiveInteger(listing.price) && category === CAR_CATEGORY_ID &&
    (adType === 's' || adType === 'sell') && !likelyPartialPrice;
}

function vehicleSample(listing, requested, asOf, maxAgeMs) {
  if (!isFullVehicleAskingPrice(listing)) return null;
  const postedAt = Date.parse(listing.posted_at);
  if (!Number.isFinite(postedAt) || postedAt > asOf || asOf - postedAt > maxAgeMs) return null;

  const adId = integerValue(listing.ad_id);
  if (!isPositiveInteger(adId)) return null;
  const attributes = Array.isArray(listing.attributes) ? listing.attributes : [];
  const titleAndAttributes = [listing.title, ...attributes.flatMap(item => [item?.label, item?.value])]
    .filter(value => typeof value === 'string').join(' ');
  const make = attributeValue(listing, 'make') ?? requested.make;
  const model = attributeValue(listing, 'model') ?? requested.model;
  const variant = attributeValue(listing, 'variant') ?? requested.variant;
  const requestedModel = modelIdentity(requested.make, requested.model);
  if (!containsTerms(titleAndAttributes, requested.make) || !containsTerms(titleAndAttributes, requestedModel) ||
      (requested.variant && !containsTerms(titleAndAttributes, requested.variant)) ||
      normalized(make) !== normalized(requested.make) || modelIdentity(make, model) !== requestedModel ||
      (requested.variant && normalized(variant) !== normalized(requested.variant))) return null;

  const year = integerValue(attributeValue(listing, 'year'));
  const mileage = integerValue(attributeValue(listing, 'mileage'));
  if (!isPositiveInteger(year) || !Number.isSafeInteger(mileage) || mileage < 0) return null;
  return {
    id: String(adId), source: SOURCE, kind: ValuationPriceKind.MARKET_ASKING,
    priceBasis: 'FULL_PRICE', priceVnd: listing.price, observedAt: postedAt,
    make: requested.make, model: requested.model, ...(variant ? { variant } : {}), year, mileage,
  };
}

function envelopeData(payload) {
  if (!payload || payload.ok !== true || !payload.data || typeof payload.data !== 'object') {
    throw new Error('Market price provider unavailable.');
  }
  return payload.data;
}

/**
 * Reads bounded, public Chợ Tốt asking-price samples through ReefAPI. The key
 * is server-side only. Raw descriptions, contacts, URLs and provider payloads
 * are discarded; only fields required by the approved vehicle matcher escape.
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-007
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-008
 */
export function createReefApiMarketPriceRepository({
  apiKey, timeoutMs = 5000, queryLimit = 10, detailLimit = 3, regionId,
  fetchImpl = globalThis.fetch,
}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000 ||
      !Number.isSafeInteger(queryLimit) || queryLimit < 1 || queryLimit > 50 ||
      !Number.isSafeInteger(detailLimit) || detailLimit < 0 || detailLimit > 5 ||
      (regionId != null && !isPositiveInteger(regionId)) || typeof fetchImpl !== 'function' ||
      (apiKey != null && (typeof apiKey !== 'string' || apiKey.trim().length < 1))) {
    throw new TypeError('Invalid ReefAPI market-price configuration.');
  }

  async function post(url, body) {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey.trim() },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error('Market price provider unavailable.');
    return envelopeData(await response.json());
  }

  return {
    async readComparables({ vehicle, asOf, maxAgeMs }) {
      if (!apiKey) return [];
      if (!isText(vehicle?.make) || !isText(vehicle?.model) ||
          (vehicle.variant != null && !isText(vehicle.variant)) ||
          !Number.isSafeInteger(asOf) || asOf < 0 || asOf > 8.64e15 ||
          !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1 || maxAgeMs > 3650 * day) {
        throw new TypeError('Invalid ReefAPI vehicle query.');
      }

      const query = searchKeywords(vehicle);
      const search = await post(SEARCH_URL, {
        q: query, category: CAR_CATEGORY_ID, ad_type: 'sell', sort: 'newest', limit: queryLimit,
        ...(regionId ? { region: regionId } : {}),
      });
      if (!Array.isArray(search.listings)) throw new Error('Market price provider unavailable.');

      const freshCandidates = search.listings.slice(0, queryLimit).filter(listing => {
        const postedAt = Date.parse(listing?.posted_at);
        return isFullVehicleAskingPrice(listing) && Number.isFinite(postedAt) &&
          postedAt <= asOf && asOf - postedAt <= maxAgeMs && isPositiveInteger(integerValue(listing.ad_id));
      });
      const unique = new Map();
      const incomplete = new Map();
      for (const listing of freshCandidates) {
        const adId = String(integerValue(listing.ad_id));
        if (unique.has(adId)) continue;
        const sample = vehicleSample(listing, vehicle, asOf, maxAgeMs);
        if (sample) unique.set(adId, sample);
        else if (!incomplete.has(adId)) incomplete.set(adId, listing);
      }

      const selected = [...incomplete].filter(([adId]) => !unique.has(adId)).slice(0, detailLimit);
      const details = await Promise.allSettled(selected.map(async ([adId, listing]) => {
        const detail = unwrapDetail(await post(DETAIL_URL, { ad_id: Number(adId) }));
        if (!detail || (detail.ad_id != null && integerValue(detail.ad_id) !== Number(adId))) return null;
        return vehicleSample({ ...listing, ...detail,
          attributes: Array.isArray(detail.attributes) ? detail.attributes : listing.attributes }, vehicle, asOf, maxAgeMs);
      }));
      for (const detail of details) {
        if (detail.status === 'fulfilled' && detail.value) unique.set(detail.value.id, detail.value);
      }
      return [...unique.values()];
    },
  };
}

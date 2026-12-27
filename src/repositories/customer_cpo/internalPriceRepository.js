import { CarStatus } from '../../constants/appConstants.js';
import { ValuationPriceKind } from '../../helpers/customer_cpo/domain/valuationPricing.js';
import { SaleStatus } from '../../constants/extendedEnums.js';

const vehicleFields = { make: 1, model: 1, variant: 1, year: 1, mileage: 1 };
const literal = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactText = value => ({
  $regex: '^' + literal(value.trim()) + '$',
  $options: 'i',
});
const name = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
const key = value => name(value).toLowerCase();

function namePattern(forms) {
  const alternatives = [...new Set(forms)].map(form => form.split(' ').map(literal).join('\\s+'));
  return { $regex: '^\\s*(?:' + alternatives.join('|') + ')\\s*$', $options: 'i' };
}

function modelForms({ make, model, variant }) {
  const brand = name(make);
  const trim = name(variant);
  let line = name(model);
  if (key(line).startsWith(key(brand) + ' ')) line = line.slice(brand.length + 1);
  if (trim && key(line).endsWith(' ' + key(trim))) line = line.slice(0, -(trim.length + 1));
  const models = [line, brand + ' ' + line];
  return { models, trimmedModels: trim ? models.map(form => form + ' ' + trim) : [] };
}

function sample(record, requested, match, kind, source, priceVnd, observedAt) {
  const { _id, make, model, variant, year, mileage } = record;
  const modelKey = key(model);
  const hasTrimInName = match.trimmedModels.some(form => key(form) === modelKey);
  if (key(make) !== key(requested.make) ||
      (!hasTrimInName && !match.models.some(form => key(form) === modelKey))) return null;

  const requestedTrim = key(requested.variant);
  const storedTrim = key(variant);
  if (requestedTrim && (storedTrim ? storedTrim !== requestedTrim : !hasTrimInName)) return null;
  // Normalize only identities verified against the explicit model and trim.
  return {
    id: String(_id), source, kind, priceVnd, priceBasis: 'FULL_PRICE', observedAt,
    make: requested.make, model: requested.model, variant: requestedTrim ? requested.variant : variant, year, mileage,
  };
}

/**
 * Reads comparable vehicles only. The calling policy owns the time and year
 * windows, query budget and final comparability/price calculation.
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-007
 */
export function createInternalPriceRepository({ cars, sales }) {
  return {
    async readComparables({ vehicle, asOf, listingMaxAgeMs, saleMaxAgeMs, yearRadius, limit, maxTimeMS }) {
      const { make, model, variant, year } = vehicle ?? {};
      if (typeof make !== 'string' || !make.trim() || typeof model !== 'string' || !model.trim() ||
          (variant != null && typeof variant !== 'string') ||
          !Number.isSafeInteger(year) || year < 1 || !Number.isSafeInteger(yearRadius) || yearRadius < 0 ||
          !Number.isSafeInteger(saleMaxAgeMs) || saleMaxAgeMs < 0 ||
          !Number.isSafeInteger(listingMaxAgeMs) || listingMaxAgeMs < 0 ||
          !Number.isSafeInteger(asOf) || asOf < 0 || asOf > 8.64e15 ||
          !Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(maxTimeMS) || maxTimeMS < 1) {
        throw new TypeError('Invalid internal price query.');
      }

      const match = modelForms(vehicle);
      const comparable = {
        make: exactText(make), model: namePattern([...match.models, ...match.trimmedModels]),
        year: { $gte: year - yearRadius, $lte: year + yearRadius },
        ...(match.trimmedModels.length > 0 ? { $or: [
          { variant: namePattern([name(variant)]) },
          { model: namePattern(match.trimmedModels), variant: { $in: [null, ''] } },
        ] } : {}),
      };
      const listingFilter = {
        ...comparable, status: CarStatus.AVAILABLE, isActive: true, price: { $gt: 0 },
        listedDate: { $gte: new Date(Math.max(0, asOf - listingMaxAgeMs)), $lte: new Date(asOf) },
      };
      const [listings, completed] = await Promise.all([
        cars.find(listingFilter, { ...vehicleFields, price: 1 })
          .sort({ listedDate: -1, _id: 1 }).limit(limit).maxTimeMS(maxTimeMS).lean(),
        sales.aggregate([
          { $match: { status: SaleStatus.COMPLETED, saleDate: { $gte: new Date(Math.max(0, asOf - saleMaxAgeMs)), $lte: new Date(asOf) }, finalPrice: { $gt: 0 } } },
          { $sort: { saleDate: -1, _id: 1 } },
          { $project: { carId: 1, finalPrice: 1, saleDate: 1 } },
          { $lookup: { from: cars.collection.name, localField: 'carId', foreignField: '_id',
            pipeline: [{ $match: comparable }, { $project: vehicleFields }], as: 'vehicle' } },
          { $unwind: '$vehicle' },
          { $limit: limit },
        ]).option({ maxTimeMS }).exec(),
      ]);

      return [
        ...listings.map(record => sample(record, vehicle, match, ValuationPriceKind.SHOWROOM_LISTING,
          'showroom-inventory', record.price, asOf)),
        ...completed.map(record => sample({ ...record.vehicle, _id: record._id }, vehicle, match,
          ValuationPriceKind.COMPLETED_SALE, 'showroom-sales', record.finalPrice, record.saleDate.getTime())),
      ].filter(Boolean);
    },
  };
}

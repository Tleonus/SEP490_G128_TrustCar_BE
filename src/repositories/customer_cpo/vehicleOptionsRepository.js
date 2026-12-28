import { CarStatus, FuelType } from '../../constants/appConstants.js';

export const MAX_VEHICLE_OPTIONS = 500;
const QUERY_BUDGET_MS = 2000;
const KNOWN_TYPES = new Set([FuelType.GASOLINE, FuelType.DIESEL, FuelType.HYBRID, FuelType.ELECTRIC]);
const tidy = value => (typeof value === 'string' && value.trim() ? value.trim().replace(/\s+/g, ' ') : null);

function toOption({ make, model, variant, year, fuelType }) {
  const option = { make: tidy(make), model: tidy(model), variant: tidy(variant), year,
    vehicleType: KNOWN_TYPES.has(fuelType) ? fuelType : null };
  return option.make && option.model && Number.isSafeInteger(year) ? option : null;
}

/**
 * Names of cars customers can already see on the public listing, for the self-assessment form.
 * Only the grouped names leave the database: no price, code or owner.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-125
 */
export function createVehicleOptionsRepository({ cars }) {
  return {
    async list() {
      const names = { make: '$make', model: '$model', variant: '$variant', year: '$year', fuelType: '$fuelType' };
      const rows = await cars.aggregate([
        { $match: { status: CarStatus.AVAILABLE, isActive: true } },
        { $group: { _id: names } },
        { $sort: { '_id.make': 1, '_id.model': 1, '_id.variant': 1, '_id.year': -1 } },
        { $limit: MAX_VEHICLE_OPTIONS },
      ]).option({ maxTimeMS: QUERY_BUDGET_MS }).exec();
      const options = new Map();
      for (const { _id } of rows) {
        const option = toOption(_id);
        if (option) options.set(JSON.stringify(option).toLowerCase(), option);
      }
      return [...options.values()];
    },
  };
}

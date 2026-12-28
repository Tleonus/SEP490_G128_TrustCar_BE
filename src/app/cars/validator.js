import Joi from 'joi';
import { CarStatus, FuelType, Transmission, DriveType, BodyType } from '../../constants/appConstants.js';
import { joiVIN, joiPlate, joiVehicleYear, joiPrice } from '../../utils/validators.js';

// ── DTO Schemas ────────────────────────────────────────────────────────────

// Whole positive VND. Unlike joiPrice(), a fractional value is rejected instead of rounded.
const joiMarketPrice = () =>
  Joi.number()
    .integer()
    .positive()
    .messages({
      'number.integer':  'Market price must be a whole number in VND.',
      'number.positive': 'Market price must be a positive number in VND.',
    });

const createCarSchema = Joi.object({
  vin:          joiVIN().required(),
  licensePlate: joiPlate().required(),

  make:    Joi.string().trim().uppercase().max(60).required(),
  model:   Joi.string().trim().max(100).required(),
  variant: Joi.string().trim().max(100).optional(),

  year:         joiVehicleYear().required(),
  bodyType:     Joi.string().valid(...Object.values(BodyType)).optional(),
  fuelType:     Joi.string().valid(...Object.values(FuelType)).optional(),
  transmission: Joi.string().valid(...Object.values(Transmission)).optional(),
  driveType:    Joi.string().valid(...Object.values(DriveType)).optional(),

  mileage:  Joi.number().integer().min(0).default(0),
  price:    joiPrice().required(),
  inventoryType: Joi.string().valid('OWNED', 'CONSIGNMENT').optional(),
  ownerType:     Joi.string().valid('COMPANY', 'INDIVIDUAL').optional(),
  marketPrice: joiMarketPrice().optional(),

  description:    Joi.string().trim().max(5000).optional(),
  conditionGrade: Joi.string().valid('A', 'B', 'C', 'D').optional(),
  internalNotes:  Joi.string().trim().max(2000).optional(),

  registrationExpiry: Joi.date().iso().optional(),
  carModelRef:        Joi.string().pattern(/^[0-9a-fA-F]{24}$/).optional(),

  specifications: Joi.object({
    engineDisplacementCC: Joi.number().optional(),
    engineCylinders:      Joi.number().integer().min(1).max(16).optional(),
    horsePower:           Joi.number().optional(),
    torqueNm:             Joi.number().optional(),
    numberOfDoors:        Joi.number().integer().min(2).max(6).optional(),
    numberOfSeats:        Joi.number().integer().min(1).max(20).optional(),
    fuelTankLiters:       Joi.number().optional(),
    fuelConsumption:      Joi.number().optional(),
    safetyRating:         Joi.string().trim().max(50).optional(),
    color:                Joi.string().trim().max(50).optional(),
    interiorColor:        Joi.string().trim().max(50).optional(),
    originCountry:        Joi.string().trim().max(50).optional(),
    importType:           Joi.string().valid('CBU', 'CKD', 'LOCAL').optional(),
    features:             Joi.array().items(Joi.string().max(100)).max(50).optional(),
  }).optional(),
});

const updateCarSchema = Joi.object({
  vin:          joiVIN().optional(),
  licensePlate: joiPlate().optional(),

  make:    Joi.string().trim().uppercase().max(60).optional(),
  model:   Joi.string().trim().max(100).optional(),
  variant: Joi.string().trim().max(100).allow('', null).optional(),
  year:    joiVehicleYear().optional(),

  bodyType:     Joi.string().valid(...Object.values(BodyType)).allow(null).optional(),
  fuelType:     Joi.string().valid(...Object.values(FuelType)).allow(null).optional(),
  transmission: Joi.string().valid(...Object.values(Transmission)).allow(null).optional(),
  driveType:    Joi.string().valid(...Object.values(DriveType)).allow(null).optional(),

  mileage: Joi.number().integer().min(0).optional(),
  price:   joiPrice().optional(),
  inventoryType: Joi.string().valid('OWNED', 'CONSIGNMENT').optional(),
  ownerType:     Joi.string().valid('COMPANY', 'INDIVIDUAL').optional(),
  priceChangeReason: Joi.string().trim().max(500).optional(),
  // null clears the market price
  marketPrice: joiMarketPrice().allow(null).optional(),

  description:    Joi.string().trim().max(5000).allow('', null).optional(),
  conditionGrade: Joi.string().valid('A', 'B', 'C', 'D').allow(null).optional(),
  internalNotes:  Joi.string().trim().max(2000).allow('', null).optional(),

  registrationExpiry: Joi.date().iso().allow(null).optional(),
  carModelRef:        Joi.string().pattern(/^[0-9a-fA-F]{24}$/).allow(null).optional(),
  specifications:     Joi.object().optional(),
}).min(1);

const statusUpdateSchema = Joi.object({
  status: Joi.string()
    .valid(...Object.values(CarStatus))
    .required()
    .messages({ 'any.required': 'Target status is required.' }),
  reason: Joi.string().trim().max(500).optional(),
});

const imageParamsSchema = Joi.object({
  id:      Joi.string().pattern(/^[0-9a-fA-F]{24}$/).required(),
  imageId: Joi.string().pattern(/^[0-9a-fA-F]{24}$/).required(),
});

export {
  createCarSchema,
  updateCarSchema,
  statusUpdateSchema,
  imageParamsSchema,
};

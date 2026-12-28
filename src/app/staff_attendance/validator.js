import Joi from 'joi';

const objectId = Joi.string().pattern(/^[0-9a-fA-F]{24}$/).lowercase().required();

const dateKey = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required();

const dayQuery = Joi.object({ date: dateKey });

const markParams = Joi.object({ date: dateKey, staffId: objectId });

const markBody = Joi.object({ present: Joi.boolean().strict().required() });

const keeperParams = Joi.object({ staffId: objectId });

const keeperBody = Joi.object({ enabled: Joi.boolean().strict().required() });

export {
  dayQuery,
  markParams,
  markBody,
  keeperParams,
  keeperBody,
};

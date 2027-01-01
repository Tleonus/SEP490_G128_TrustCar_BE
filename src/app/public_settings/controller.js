/**
 * @file public_settings/controller.js
 * @description The showroom settings everyone may read. Adds the length of a car visit, which is
 * a rule of the system and not a setting the Manager edits.
 */

import { sendSuccess } from '../../utils/apiResponse.js';
import { VISIT_MINUTES } from '../../helpers/sell_requests/domain/visitTime.js';
import { getBaseSettings as readBaseSettings } from '../base_settings/service.js';

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-181 */
export const getBaseSettings = async (_req, res, next) => {
  try {
    const settings = await readBaseSettings();
    const businessHours = { ...settings.businessHours, visitMinutes: VISIT_MINUTES };
    return sendSuccess(res, 200, 'Showroom settings retrieved successfully.', { ...settings, businessHours });
  } catch (error) {
    return next(error);
  }
};

/**
 * @file staff_sell_requests/service.js
 * @description Composes the staff sell-request application from its use cases and adapters.
 */

import User from '../users/model.js';
import Customer from '../../models/Customer.js';
import { cloudinary } from '../../config/cloudinary.js';
import { roleNamesOf } from '../../helpers/auth/effectivePermissions.js';
import { createCloudinaryValuationMedia } from '../../helpers/customer_cpo/valuationEvidence.js';
import { createStaffSellRequestActions } from '../../helpers/sell_requests/usecases/staffActions.js';
import { createFormTemplateRepository } from '../../repositories/inspections/formTemplateRepository.js';
import { getBaseSettings } from '../base_settings/service.js';
import {
  contractMedia, getRuntimeRepository, handoverMedia, handoverPageMedia, inspectionMedia, notifier,
} from '../customer_sell_requests/service.js';

const staff = {
  /** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-019 */
  async findById(id) {
    const user = await User.findById(id).select('fullName roleName roleNames isActive lockedUntil').lean();
    if (!user) return null;
    const locked = Boolean(user.lockedUntil) && new Date(user.lockedUntil) > new Date();
    return { id: String(user._id), name: user.fullName ?? null, roles: roleNamesOf(user), active: user.isActive === true && !locked };
  },
};

const customers = {
  async namesOf(ids) {
    const rows = await Customer.find({ _id: { $in: ids } }).select('fullName').lean();
    return new Map(rows.map(row => [String(row._id), row.fullName ?? null]));
  },
};

const media = createCloudinaryValuationMedia({ cloudinary, timeoutMs: 15000 });

async function showroom() {
  const { contact } = await getBaseSettings();
  return { name: contact.showroomName, address: contact.address, phone: contact.phone };
}

export async function getRuntimeApplication() {
  return createStaffSellRequestActions({
    sellRequests: await getRuntimeRepository(), staff, customers, media, inspectionMedia,
    inspectionTemplates: createFormTemplateRepository(), showroom, contractMedia,
    businessHours: async () => (await getBaseSettings()).businessHours,
    handoverMedia, handoverPageMedia,
    notify: notifier.notify,
  });
}

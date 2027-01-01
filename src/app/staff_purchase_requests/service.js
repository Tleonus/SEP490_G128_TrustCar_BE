/**
 * @file staff_purchase_requests/service.js
 * @description Composes the staff purchase application from its use cases and adapters.
 */

import User from '../users/model.js';
import { cloudinary } from '../../config/cloudinary.js';
import { reassignVisit } from '../../helpers/appointments/appointmentAssigneeService.js';
import { findCustomerWithAccount } from '../../helpers/appointments/appointmentQueries.js';
import { createCloudinaryValuationMedia } from '../../helpers/customer_cpo/valuationEvidence.js';
import { notifyPurchase } from '../../helpers/purchase_requests/purchaseMail.js';
import { createStaffPurchaseActions } from '../../helpers/purchase_requests/usecases/staffActions.js';
import { findCustomersByIds } from '../../repositories/depositRepository.js';
import { getPurchaseParts, staffName } from '../customer_purchase_requests/service.js';

/** Scans of deposit policies signed at the showroom. */
const media = createCloudinaryValuationMedia({ cloudinary, timeoutMs: 15000, folder: 'trustcar/purchase-policy-slips' });

const people = {
  staffName,
  customerWithAccount: findCustomerWithAccount,
  async customer(id) {
    const [found] = await findCustomersByIds([id]);
    return found ? { id: String(found._id), fullName: found.fullName ?? null, phone: found.phone ?? null, email: found.email ?? null } : null;
  },
  async namesOf(ids) {
    if (ids.length === 0) return new Map();
    return new Map((await findCustomersByIds(ids)).map(({ _id, fullName }) => [String(_id), fullName ?? null]));
  },
  /** The account a deposit belongs to. */
  async accountOf(customerId) {
    const user = await User.findOne({ customer: customerId, roleName: 'CUSTOMER', isActive: true }).select('_id').lean();
    return user && { _id: user._id, customer: customerId };
  },
};

export const getRuntimeApplication = async () => createStaffPurchaseActions({
  ...await getPurchaseParts(), people, media, reassignVisit, notify: notifyPurchase,
});

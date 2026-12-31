/**
 * @file customer_purchase_requests/service.js
 * @description Composes the purchase applications from their use cases and the adapters of the
 * deposit, car, appointment and settings modules.
 */

import Appointment from '../appointments/model.js';
import User from '../users/model.js';
import { createDeposit, expireDeposit, toDepositDto } from '../deposits/service.js';
import { findCarByKey, findDepositById } from '../../repositories/depositRepository.js';
import { getPurchaseRequests } from '../../repositories/purchase_requests/runtimePurchaseRequests.js';
import { purchaseVisits } from '../../helpers/purchase_requests/purchaseVisits.js';
import { createCustomerPurchaseActions } from '../../helpers/purchase_requests/usecases/customerActions.js';
import { createDepositActions } from '../../helpers/purchase_requests/usecases/depositActions.js';
import { createPurchaseTools } from '../../helpers/purchase_requests/usecases/purchaseTools.js';
import { createSubmitPurchase } from '../../helpers/purchase_requests/usecases/submitPurchase.js';
import { getBaseSettings } from '../base_settings/service.js';

export const staffName = async id => (await User.findOne({ _id: id }).select('fullName').lean())?.fullName ?? null;

const showroom = async () => {
  const { contact } = await getBaseSettings();
  return { name: contact.showroomName, address: contact.address, phone: contact.phone };
};

/** Deposits as the purchase use cases need them. */
const deposits = {
  create: createDeposit,
  /** The stored deposit; one past its deadline is ended first. */
  async findCurrent(id) {
    const deposit = await findDepositById(id);
    if (!deposit?.holdActive || new Date(deposit.expiresAt) > new Date()) return deposit;
    const ended = await expireDeposit(id);
    return { ...(ended ?? await findDepositById(id)), closedNow: true };
  },
  async view(id, { staff = false }) {
    const deposit = await findDepositById(id);
    if (!deposit) return null;
    return {
      view: { ...toDepositDto(deposit, { forStaff: staff }), paymentReference: deposit.paymentReference ?? null }, agreement: deposit.agreement ?? null,
    };
  },
};

/** The parts both applications share. @returns {Promise<object>} */
export async function getPurchaseParts({ now = Date.now } = {}) {
  const store = await getPurchaseRequests();
  const tools = createPurchaseTools({
    store, deposits, findCar: findCarByKey, showroom, now, findVisit: id => Appointment.findOne({ _id: id }).lean(),
  });
  return {
    store, visits: purchaseVisits, tools, now,
    depositActions: createDepositActions({ tools, deposits, now }),
    submitPurchase: createSubmitPurchase({ store, visits: purchaseVisits, findCar: findCarByKey, nameOf: staffName, now }),
  };
}

export const getRuntimeApplication = async () => createCustomerPurchaseActions(await getPurchaseParts());

/**
 * @file helpers/sell_requests/contractViews.js
 * @description What each side may see of a consignment contract. Every returned property is
 * listed, so storage paths and new fields stay private.
 */

import { approvedContract } from './domain/contract.js';
import { activePayment } from './domain/payment.js';
import { CONTRACT_STATUSES, SellRequestAction } from './domain/status.js';

const contractActions = new Set([
  SellRequestAction.CLAIM_CONTRACT, SellRequestAction.REASSIGN_CONTRACT, SellRequestAction.SAVE_CONTRACT,
  SellRequestAction.SUBMIT_CONTRACT, SellRequestAction.APPROVE_CONTRACT, SellRequestAction.REJECT_CONTRACT,
  SellRequestAction.REOPEN_CONTRACT, SellRequestAction.SIGN_CONTRACT, SellRequestAction.RECORD_PAYMENT,
  SellRequestAction.VOID_PAYMENT, SellRequestAction.STOP_CONTRACT,
]);
const handoverActions = new Set([
  SellRequestAction.CLAIM_HANDOVER, SellRequestAction.REASSIGN_HANDOVER, SellRequestAction.SAVE_HANDOVER,
  SellRequestAction.SUBMIT_HANDOVER, SellRequestAction.APPROVE_HANDOVER, SellRequestAction.REJECT_HANDOVER,
]);

export const contractHandlerOf = ({ contract }) => contract?.handler ?? null;

/** For the person who handles the contract and the Manager. */
export function staffContract({ contract, payments = [] }) {
  if (!contract) return null;
  const { draft, versions, pages, signature } = contract;
  return { draft, versions, signature, pages: pages.map(({ id }) => ({ id })), payments };
}

/**
 * The approved terms and the money received; nothing while the contract is being prepared.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-095
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-096
 */
export function customerContract(record) {
  const approved = approvedContract(record);
  if (!approved) return null;
  const payment = activePayment(record);
  return {
    version: approved.version, terms: approved.terms, signedOn: record.contract.signature?.signedOn ?? null,
    payment: payment && { amountVnd: payment.amountVnd, method: payment.method, receivedOn: payment.receivedOn },
  };
}

/**
 * Data of the printed contract. The wording lives in the web application.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-082
 */
export function printableContract(record) {
  const approved = CONTRACT_STATUSES.includes(record.status) ? approvedContract(record) : null;
  if (!approved) return null;
  const { version, terms, showroom, decidedAt } = approved;
  return { code: record.code, version, terms, showroom, approvedAt: decidedAt };
}

/** Other staff see that a contract or handover step happened, not why or on which terms. */
export function historyFor(record, { withContract, withHandover }) {
  return record.history.map(({ at, action, actorName, actorRole, from, to, reason, detail }) => {
    const hidden = (!withContract && contractActions.has(action)) || (!withHandover && handoverActions.has(action));
    return { at, action, actorName, actorRole, from, to, reason: hidden ? null : reason, detail: hidden ? null : detail };
  });
}

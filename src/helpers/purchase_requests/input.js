/**
 * @file helpers/purchase_requests/input.js
 * @description Cleans what a customer or a staff member types into a purchase request.
 */

import { createHash } from 'node:crypto';
import { isValidVietnamesePhone, normalizePhone } from '../../utils/validators.js';
import { PaymentPlan, purchaseError } from './domain/status.js';

const MAX_NOTE = 500;
const MAX_PRICE = 100_000_000_000;
const text = value => (typeof value === 'string' ? value.trim() : '');

export function noteOf(value, field = 'note') {
  const note = text(value);
  if (note.length > MAX_NOTE) throw purchaseError('VALIDATION_ERROR', [{ field, message: `Tối đa ${MAX_NOTE} ký tự.` }]);
  return note || null;
}

export function reasonOf(value) {
  const reason = noteOf(value, 'reason');
  if (!reason) throw purchaseError('REASON_REQUIRED', [{ field: 'reason', message: 'Vui lòng nhập lý do.' }]);
  return reason;
}

/** @ears .sdd/features/car-purchase/SPEC.md#REQ-001 */
export function readPurchase({ contactPhone, paymentPlan, desiredPriceVnd = null, note }) {
  const errors = [];
  if (!isValidVietnamesePhone(contactPhone)) errors.push({ field: 'contactPhone', message: 'Số điện thoại không đúng.' });
  if (!Object.values(PaymentPlan).includes(paymentPlan)) errors.push({ field: 'paymentPlan', message: 'Vui lòng chọn cách trả tiền.' });
  if (desiredPriceVnd !== null && !(Number.isSafeInteger(desiredPriceVnd) && desiredPriceVnd > 0 && desiredPriceVnd <= MAX_PRICE)) {
    errors.push({ field: 'desiredPriceVnd', message: 'Giá mong muốn không hợp lệ.' });
  }
  if (errors.length > 0) throw purchaseError('VALIDATION_ERROR', errors);
  return { contactPhone: normalizePhone(contactPhone), paymentPlan, desiredPriceVnd, note: noteOf(note) };
}

/** Tells a repeated submission from a different one sent with the same reference. */
export const payloadHash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

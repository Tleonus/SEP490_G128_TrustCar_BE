/**
 * @file helpers/purchase_requests/purchaseMail.js
 * @description Tells the customer, and for a paid deposit also the person in charge, that a
 * purchase request moved on. The e-mail carries the code, the car and a link; phone numbers and
 * the wished price stay behind sign-in. Sending runs in the background and never changes what was
 * already saved.
 */

import User from '../../app/users/model.js';
import { emailButton, frontendUrl } from '../../utils/emailLayout.js';
import { findCustomerContact } from '../appointments/appointmentQueries.js';
import { vnDateKey } from '../appointments/appointmentSlotRules.js';
import { PurchaseAction as Action } from './domain/status.js';

const escapeHtml = text => String(text).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

const visitOf = ({ scheduledAt }) => {
  const at = new Date(scheduledAt);
  const time = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Ho_Chi_Minh' }).format(at);
  return `${time} ngày ${vnDateKey(at).split('-').reverse().join('/')}`;
};

const customerMessages = Object.freeze({
  [Action.CONFIRM]: record => ['Lịch xem xe đã xác nhận', `Showroom đã xác nhận lịch xem lúc ${visitOf(record)}. Mời bạn đọc chính sách và chọn cọc giữ xe hoặc đến xem không cọc.`],
  [Action.CREATE_FOR_CUSTOMER]: record => ['Đơn mua xe của bạn', `Nhân viên đã tạo đơn mua và hẹn bạn xem xe lúc ${visitOf(record)}.`],
  [Action.CANCEL]: record => ['Đơn mua xe đã hủy', record.history.at(-1)?.detail?.cause === 'CAR_UNAVAILABLE'
    ? 'Xe không còn bán nên đơn và lịch xem đã hủy. Bạn có thể chọn xe khác tại showroom.' : 'Đơn mua và lịch xem đã được hủy.'],
  [Action.DEPOSIT_PAID]: record => ['Đã nhận tiền cọc', `Showroom đã nhận tiền cọc và giữ xe cho bạn. Hẹn gặp bạn lúc ${visitOf(record)}.`],
  [Action.DEPOSIT_ENDED]: () => ['Lượt giữ xe đã kết thúc', 'Lượt giữ xe chưa thanh toán đã kết thúc. Bạn có thể chọn lại trong đơn mua.'],
  [Action.DEPOSIT_REVIEW]: () => ['Tiền cọc đang được xử lý', 'Lượt giữ xe đã kết thúc. Showroom đang kiểm tra tiền cọc theo chính sách và sẽ liên hệ với bạn.'],
  [Action.DEPOSIT_REFUNDED]: () => ['Đã ghi nhận hoàn cọc', 'Showroom đã ghi nhận hoàn tiền cọc của bạn.'],
});

/** @ears .sdd/features/car-purchase/SPEC.md#REQ-009 */
export function buildPurchaseMail([title, text], record, path) {
  const link = `${frontendUrl()}${path}/${encodeURIComponent(record.id)}`;
  const car = `${record.car.title} (${record.car.vehicleCode})`;
  return {
    subject: `${title} ${record.code}`,
    html: `<p>Xin chào,</p><p>${escapeHtml(text)}</p><p>Đơn <strong>${record.code}</strong>, xe ${escapeHtml(car)}.</p>${emailButton('Xem đơn mua', link)}`,
    text: `${text} Đơn ${record.code}, xe ${car}. Xem tại ${link}`,
  };
}

const defaults = {
  send: async message => (await import('../../config/mailer.js')).sendMail(message),
  customerContact: findCustomerContact,
  staffContact: id => User.findOne({ _id: id }).select('fullName email').lean(),
};
let ports = defaults;
/** For tests; `null` restores the real mailer. */
export const setPurchaseMailPorts = (value) => { ports = value ? { ...defaults, ...value } : defaults; };

const pending = new Set();

function deliver(event, code, contactOf, message) {
  const task = Promise.resolve().then(contactOf).then(async contact => {
    if (contact?.email) await ports.send({ to: contact.email, toName: contact.fullName ?? '', ...message });
  }).catch(error => {
    // Provider messages may contain the address, so only the error name is logged.
    console.error(`Purchase e-mail failed (${event}, ${code}): ${error?.name ?? 'Error'}`);
  }).finally(() => pending.delete(task));
  pending.add(task);
}

/**
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-009
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-010
 * @ears .sdd/features/car-purchase/SPEC.md#REQ-017
 * @param {{ record: object, event: string }} job
 */
export function notifyPurchase({ record, event }) {
  const message = customerMessages[event]?.(record);
  if (!message) return;
  deliver(event, record.code, () => ports.customerContact(record.ownerId), buildPurchaseMail(message, record, '/don-mua'));
  if (event === Action.DEPOSIT_PAID && record.handler) {
    const forStaff = ['Khách đã trả cọc', `Khách đã trả cọc và hẹn xem xe lúc ${visitOf(record)}.`];
    deliver(event, record.code, () => ports.staffContact(record.handler.id), buildPurchaseMail(forStaff, record, '/admin/don-mua'));
  }
}

/** For tests. */
export const settlePurchaseMail = async () => { while (pending.size > 0) await Promise.allSettled([...pending]); };

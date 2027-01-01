/**
 * @file helpers/sell_requests/sellRequestMail.js
 * @description Tells the customer that a result is ready. The e-mail carries only the request
 * code and a link; prices and phone numbers stay behind sign-in. Sending runs in the background
 * and can never change what was already saved.
 */

import { emailButton, frontendUrl } from '../../utils/emailLayout.js';

const messages = Object.freeze({
  CLAIMED: { subject: 'Showroom đã tiếp nhận hồ sơ', text: 'Showroom đã tiếp nhận và đang thẩm định lần 1 cho hồ sơ' },
  QUOTED: { subject: 'Đã có kết quả thẩm định', text: 'Showroom đã có kết quả thẩm định lần 1 cho hồ sơ' },
  REJECTED: { subject: 'Hồ sơ bán xe đã có phản hồi', text: 'Showroom đã phản hồi hồ sơ' },
  OFFERED: { subject: 'Đã có giá mua xe', text: 'Showroom đã thẩm định xe và gửi giá mua cho hồ sơ' },
  INSPECTION_DELAYED: { subject: 'Xe cần kiểm tra thêm', text: 'Showroom cần kiểm tra thêm và đã hẹn ngày có kết quả cho hồ sơ' },
  DECISION_RECORDED: { subject: 'Đã ghi câu trả lời của bạn', text: 'Showroom đã ghi câu trả lời bạn ký tại showroom cho hồ sơ' },
  DECISION_CANCELLED: { subject: 'Câu trả lời đã được hủy', text: 'Showroom đã hủy câu trả lời ghi tại showroom để bạn trả lời lại cho hồ sơ' },
  VISIT_MISSED: { subject: 'Bạn đã lỡ lịch mang xe đến', text: 'Bạn có thể đặt lại ngày mang xe đến cho hồ sơ' },
  PURCHASE_APPROVED: { subject: 'Showroom đã duyệt mua xe', text: 'Showroom đã duyệt mua xe của hồ sơ' },
  CONTRACT_APPROVED: { subject: 'Hợp đồng ký gửi đã sẵn sàng', text: 'Mời bạn đến showroom ký hợp đồng ký gửi cho hồ sơ' },
  PAYMENT_RECORDED: { subject: 'Showroom đã ghi nhận khoản tiền', text: 'Showroom đã ghi nhận khoản bạn nộp cho hồ sơ' },
  PAYMENT_VOIDED: { subject: 'Ghi nhận khoản tiền đã được hủy', text: 'Showroom đã hủy một lần ghi nhận tiền để nhập lại cho hồ sơ' },
  HANDOVER_APPROVED: { subject: 'Showroom đã nhận xe ký gửi', text: 'Showroom đã nhận xe và bắt đầu ký gửi cho hồ sơ' },
  RETURNED: { subject: 'Hồ sơ bán xe đã kết thúc', text: 'Showroom trả lại xe và kết thúc hồ sơ' },
});

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-032
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-070
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-097
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-119
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-176
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-183
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-189
 */
export function buildSellRequestMail(event, { id, code }) {
  const { subject, text } = messages[event];
  const link = `${frontendUrl()}/ban-xe?ho-so=${encodeURIComponent(id)}`;
  return {
    subject: `${subject} ${code}`,
    html: `<p>Xin chào,</p><p>${text} <strong>${code}</strong>. Vui lòng đăng nhập để xem chi tiết.</p>${emailButton('Xem hồ sơ', link)}`,
    text: `${text} ${code}. Xem chi tiết tại ${link}`,
  };
}

const sendWithMailer = async message => {
  const { sendMail } = await import('../../config/mailer.js');
  return sendMail(message);
};

/** @param {{ findContact: (customerId: string) => Promise<{ email?: string, fullName?: string }|null>, send?: Function }} ports */
export function createSellRequestNotifier({ findContact, send = sendWithMailer }) {
  const pending = new Set();

  async function deliver({ event, request }) {
    const contact = await findContact(request.ownerId);
    if (!contact?.email) {
      console.warn(`Sell request e-mail skipped (${event}, ${request.code}): no e-mail address.`);
      return;
    }
    await send({ to: contact.email, toName: contact.fullName ?? '', ...buildSellRequestMail(event, request) });
  }

  return {
    /**
     * Fire and forget. Provider messages may contain the address, so only the error name is logged.
     * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-033
     */
    notify(job) {
      const task = deliver(job)
        .catch(error => console.error(`Sell request e-mail failed (${job.event}, ${job.request.code}): ${error?.name ?? 'Error'}`))
        .finally(() => pending.delete(task));
      pending.add(task);
    },
    /** For tests. */
    async settle() {
      while (pending.size > 0) await Promise.allSettled([...pending]);
    },
  };
}

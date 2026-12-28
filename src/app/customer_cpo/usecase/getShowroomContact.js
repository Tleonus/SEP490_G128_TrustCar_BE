import { isValidVietnamesePhone, normalizePhone } from '../../../utils/validators.js';

const socialChannels = [
  ['ZALO', 'zaloUrl'],
  ['MESSENGER', 'messengerUrl'],
  ['FACEBOOK', 'facebookUrl'],
];

const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u;

function webUrl(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!/^https?:\/\/[^/\\\s]/i.test(text) || /[\s\\]/u.test(text)) return null;
  try {
    const url = new URL(text);
    return url.username || url.password ? null : url.href;
  } catch {
    return null;
  }
}

function contactChannels(contact) {
  const channels = [];
  if (isValidVietnamesePhone(contact?.phone)) {
    channels.push({ kind: 'PHONE', value: normalizePhone(contact.phone) });
  }
  const email = typeof contact?.email === 'string' ? contact.email.trim() : '';
  if (emailPattern.test(email)) channels.push({ kind: 'EMAIL', value: email });

  for (const [kind, field] of socialChannels) {
    const url = webUrl(contact?.[field]);
    if (url) channels.push({ kind, value: url });
  }
  return channels;
}

/**
 * The settings reader supplies public showroom contact details. The sell-request
 * reader reports whether customers can submit a request at this time.
 * This read has no assessment or valuation prerequisite.
 *
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-009
 * @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-010
 */
export function createGetShowroomContact({ settings, sellRequests }) {
  return async function getShowroomContact() {
    const [direct, request] = await Promise.allSettled([
      (async () => settings.readContact())(),
      (async () => sellRequests.isAvailable())(),
    ]);
    const channels = direct.status === 'fulfilled' ? contactChannels(direct.value) : [];
    const result = {
      label: 'Liên hệ showroom',
      status: channels.length > 0 ? 'AVAILABLE' : 'UNAVAILABLE',
      channels,
      canSubmitSellRequest: request.status === 'fulfilled' && request.value === true,
    };
    if (channels.length === 0) result.message = 'Kênh liên hệ trực tiếp với showroom hiện chưa khả dụng.';
    return result;
  };
}

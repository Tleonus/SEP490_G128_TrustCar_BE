import { describe, expect, jest, test } from '@jest/globals';
import { createGetShowroomContact } from '../src/helpers/customer_cpo/usecases/getShowroomContact.js';

function fixture(contact, allowsRequest = true) {
  const settings = { readContact: jest.fn(async () => contact) };
  const sellRequests = { isAvailable: jest.fn(async () => allowsRequest) };
  const getContact = createGetShowroomContact({ settings, sellRequests });
  return { getContact, settings, sellRequests };
}

describe('Customer CPO showroom contact', () => {
  test.each([
    ['skips valuation', { preliminaryStatus: 'ELIGIBLE', valuation: null }],
    ['does not pass the preliminary assessment', { preliminaryStatus: 'INELIGIBLE', valuation: null }],
    ['has no usable price data', { preliminaryStatus: 'ELIGIBLE', valuation: { status: 'UNAVAILABLE' } }],
  ])('shows the configured contact options when the customer %s', async (_scenario, assessmentState) => {
    const { getContact, settings, sellRequests } = fixture({
      phone: '+84 900 000 000',
      email: ' contact@example.com ',
      zaloUrl: ' https://example.com/zalo ',
      messengerUrl: 'https://example.com/chat',
      facebookUrl: 'https://example.com/showroom',
      privateField: 'private staff contact',
    });

    await expect(getContact(assessmentState)).resolves.toEqual({
      label: 'Liên hệ showroom',
      status: 'AVAILABLE',
      channels: [
        { kind: 'PHONE', value: '0900000000' },
        { kind: 'EMAIL', value: 'contact@example.com' },
        { kind: 'ZALO', value: 'https://example.com/zalo' },
        { kind: 'MESSENGER', value: 'https://example.com/chat' },
        { kind: 'FACEBOOK', value: 'https://example.com/showroom' },
      ],
      canSubmitSellRequest: true,
    });
    expect(settings.readContact).toHaveBeenCalledWith();
    expect(sellRequests.isAvailable).toHaveBeenCalledWith();
  });

  test.each([null, {}, {
    phone: '1234', email: 'invalid-address', zaloUrl: 'javascript:alert(1)',
    messengerUrl: '//example.com/chat', facebookUrl: 'https://user:pass@example.com/showroom',
  }])('shows the sell-request option when there is no valid direct channel', async contact => {
    const { getContact } = fixture(contact);
    await expect(getContact()).resolves.toEqual({
      label: 'Liên hệ showroom',
      status: 'UNAVAILABLE',
      message: 'Kênh liên hệ trực tiếp với showroom hiện chưa khả dụng.',
      channels: [],
      canSubmitSellRequest: true,
    });
  });

  test('keeps valid channels when some configured values are malformed', async () => {
    const { getContact } = fixture({
      phone: 'unavailable', email: 'contact@example.com',
      zaloUrl: 'https://', messengerUrl: 'https:///example.com', facebookUrl: 'https://example.com/show room',
    }, false);
    await expect(getContact()).resolves.toEqual({
      label: 'Liên hệ showroom',
      status: 'AVAILABLE',
      channels: [{ kind: 'EMAIL', value: 'contact@example.com' }],
      canSubmitSellRequest: false,
    });
  });

  test('preserves the request option when reading direct channels fails', async () => {
    const { getContact, settings } = fixture(null);
    settings.readContact.mockRejectedValue(new Error('internal settings error'));
    await expect(getContact()).resolves.toEqual({
      label: 'Liên hệ showroom',
      status: 'UNAVAILABLE',
      message: 'Kênh liên hệ trực tiếp với showroom hiện chưa khả dụng.',
      channels: [],
      canSubmitSellRequest: true,
    });
  });

  test('keeps a direct channel when checking the request option fails', async () => {
    const { getContact, sellRequests } = fixture({ phone: '0900000000' });
    sellRequests.isAvailable.mockImplementation(() => {
      throw new Error('internal intake error');
    });
    await expect(getContact()).resolves.toMatchObject({
      status: 'AVAILABLE',
      channels: [{ kind: 'PHONE', value: '0900000000' }],
      canSubmitSellRequest: false,
    });
  });

  test('reports unavailable channels when the request capability is unknown', async () => {
    const { getContact } = fixture(null, 'true');
    await expect(getContact()).resolves.toEqual({
      label: 'Liên hệ showroom',
      status: 'UNAVAILABLE',
      message: 'Kênh liên hệ trực tiếp với showroom hiện chưa khả dụng.',
      channels: [],
      canSubmitSellRequest: false,
    });
  });
});

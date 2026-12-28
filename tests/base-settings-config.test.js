import { getDefaultBaseSettings, toPublicBaseSettings } from '../src/app/base_settings/config.js';

describe('base settings configuration', () => {
  test('ships safe defaults for a fresh database', () => {
    const settings = getDefaultBaseSettings();

    expect(settings.contact.phoneHref).toBe('tel:0856098686');
    expect(settings.contact.showroomDisplay).toContain('Showroom TrustCar');
    expect(settings.businessHours.weeklySchedule).toHaveLength(7);
    expect(settings.businessHours.weeklySchedule[0].isOpen).toBe(false);
    expect(settings.testDrive).toEqual({
      slotDurationMinutes: 60,
      maxGuestsPerSlot: 3,
      slotTimes: ['08:00', '10:00', '13:00', '15:00'],
      openTime: '09:00',
      closeTime: '17:00',
      lunchBreakStart: '12:00',
      lunchBreakEnd: '13:00',
    });
  });

  test('derives legacy homepage display values from editable fields', () => {
    const settings = toPublicBaseSettings({
      contact: { showroomName: 'TrustCar Q1', address: '123 Lê Lợi', phone: '0901234567' },
      businessHours: {
        weeklySchedule: [
          { dayOfWeek: 0, label: 'Chủ nhật', isOpen: false, openTime: null, closeTime: null },
          ...Array.from({ length: 6 }, (_, index) => ({
            dayOfWeek: index + 1,
            label: `Thứ ${index + 2}`,
            isOpen: true,
            openTime: '09:00',
            closeTime: '17:00',
          })),
        ],
      },
      testDrive: { slotDurationMinutes: 60, maxGuestsPerSlot: 1 },
    });

    expect(settings.contact.phoneDisplay).toBe('0901 234 567');
    expect(settings.contact.showroomHours).toBe('09:00 - 17:00 vào ngày mở cửa');
  });
});

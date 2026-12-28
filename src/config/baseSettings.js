/**
 * Canonical showroom configuration used by the public website and scheduling engine.
 * Keep editable business data here instead of duplicating values in frontend code.
 */

export const BASE_SETTINGS_KEY = 'showroom.base_settings';
export const BASE_SETTINGS_GROUP = 'SHOWROOM';
export const SETTINGS_TIMEZONE = 'Asia/Ho_Chi_Minh';

export const DAY_LABELS = Object.freeze([
  'Chủ nhật',
  'Thứ 2',
  'Thứ 3',
  'Thứ 4',
  'Thứ 5',
  'Thứ 6',
  'Thứ 7',
]);

const defaultWeeklySchedule = DAY_LABELS.map((label, dayOfWeek) => ({
  dayOfWeek,
  label,
  isOpen: dayOfWeek !== 0,
  openTime: dayOfWeek !== 0 ? '08:00' : null,
  closeTime: dayOfWeek !== 0 ? '20:00' : null,
}));

export const DEFAULT_BASE_SETTINGS = Object.freeze({
  contact: {
    showroomName: 'Showroom TrustCar',
    address: 'Số 18 Hoàng Quán Chi, Cầu Giấy, Hà Nội',
    phone: '0856098686',
    email: 'support@trustcar.vn',
    mapUrl: 'https://www.google.com/maps/search/?api=1&query=Showroom+TrustCar%2C+S%E1%BB%91+18+Ho%C3%A0ng+Qu%C3%A1n+Chi%2C+C%E1%BA%A7u+Gi%E1%BA%A5y%2C+H%C3%A0+N%E1%BB%99i',
    zaloUrl: 'https://zalo.me/0856098686',
    facebookUrl: 'https://www.facebook.com/tronghieu.7297',
    messengerUrl: 'https://m.me/tronghieu.7297',
    tiktokUrl: 'https://www.tiktok.com/@hieu_xeluot?is_from_webapp=1&sender_device=pc',
    tiktokHandle: '@hieu_xeluot',
  },
  businessHours: {
    timezone: SETTINGS_TIMEZONE,
    weeklySchedule: defaultWeeklySchedule,
    holidays: [],
  },
  testDrive: {
    slotDurationMinutes: 60,
    maxGuestsPerSlot: 3,
    slotTimes: ['08:00', '10:00', '13:00', '15:00'],
    openTime: '09:00',
    closeTime: '17:00',
    lunchBreakStart: '12:00',
    lunchBreakEnd: '13:00',
  },
});

/** Placeholder values shipped before the showroom had its real address; settings saved back then still hold them. */
const LEGACY_CONTACT = Object.freeze({
  address: ['Quận 1, TP. Hồ Chí Minh', '123 Đường ABC, Quận 1, TP. Hồ Chí Minh'],
  mapUrl: ['https://www.google.com/maps/search/?api=1&query=Showroom+TrustCar%2C+Qu%E1%BA%ADn+1%2C+TP.+H%E1%BB%93+Ch%C3%AD+Minh'],
});

/** Reads a saved contact without the old placeholders, so the real defaults take their place. */
export const withoutLegacyContact = (contact = {}) => Object.fromEntries(
  Object.entries(contact).filter(([key, value]) => !LEGACY_CONTACT[key]?.includes(String(value ?? '').trim())),
);

const clone = (value) => JSON.parse(JSON.stringify(value));

/**
 * Checks test-drive hours once partial input is merged with the current values,
 * since a single submitted field can only be judged against the others.
 * HH:mm strings compare correctly as text.
 * @returns {string|null} what is wrong, or null when the hours are valid
 */
export const findTestDriveHoursError = ({ openTime, closeTime, lunchBreakStart, lunchBreakEnd }) => {
  if (openTime >= closeTime) return 'testDrive.closeTime must be later than testDrive.openTime.';
  if (lunchBreakStart >= lunchBreakEnd) return 'testDrive.lunchBreakEnd must be later than testDrive.lunchBreakStart.';
  if (lunchBreakStart < openTime || lunchBreakEnd > closeTime) return 'The lunch break must be within the test-drive hours.';
  return null;
};

const formatTimeRange = (day) => {
  if (!day.isOpen) return 'Đóng cửa';
  return `${day.openTime} - ${day.closeTime}`;
};

/**
 * Adds compatibility/display values consumed by the current homepage constants.
 * Canonical editable values remain contact/businessHours/testDrive.
 */
export const toPublicBaseSettings = (settings) => {
  const value = clone(settings);
  const contact = value.contact;
  const weeklySchedule = value.businessHours.weeklySchedule;

  const openDays = weeklySchedule.filter((day) => day.isOpen);
  const allOpenDaysShareHours = openDays.length > 0
    && openDays.every((day) => day.openTime === openDays[0].openTime && day.closeTime === openDays[0].closeTime);

  const showroomHours = allOpenDaysShareHours
    ? `${openDays[0].openTime} - ${openDays[0].closeTime} ${openDays.length === 7 ? 'hàng ngày' : 'vào ngày mở cửa'}`
    : weeklySchedule.map((day) => `${day.label}: ${formatTimeRange(day)}`).join(' · ');

  return {
    ...value,
    contact: {
      ...contact,
      phoneDisplay: contact.phone.replace(/(\d{4})(\d{3})(\d{3})/, '$1 $2 $3'),
      phoneHref: `tel:${contact.phone}`,
      showroomDisplay: `${contact.showroomName}, ${contact.address}`,
      showroomHours,
    },
  };
};

export const getDefaultBaseSettings = () => toPublicBaseSettings(DEFAULT_BASE_SETTINGS);

export default {
  BASE_SETTINGS_KEY,
  BASE_SETTINGS_GROUP,
  SETTINGS_TIMEZONE,
  DAY_LABELS,
  DEFAULT_BASE_SETTINGS,
  getDefaultBaseSettings,
  toPublicBaseSettings,
};

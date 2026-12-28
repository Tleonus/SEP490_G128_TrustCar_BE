/**
 * @file tests/appointment-location.test.js
 * @description Appointments take place at the real showroom address, also those booked while the
 * placeholder address was still in the code.
 */

import { appointmentLocation, SHOWROOM_LOCATION } from '../src/constants/appointmentRules.js';

test('new appointments use the address of the showroom settings', () => {
  expect(SHOWROOM_LOCATION).toBe('Showroom TrustCar, Số 18 Hoàng Quán Chi, Cầu Giấy, Hà Nội');
});

test.each([
  ['Showroom TrustCar, Quận 1, TP. Hồ Chí Minh', SHOWROOM_LOCATION],
  ['Nhà khách, Hà Đông', 'Nhà khách, Hà Đông'], [null, null], [undefined, null],
])('%s is shown as %s', (stored, shown) => expect(appointmentLocation(stored)).toBe(shown));

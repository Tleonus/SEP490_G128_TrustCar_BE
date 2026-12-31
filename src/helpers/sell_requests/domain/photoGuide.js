/**
 * @file helpers/sell_requests/domain/photoGuide.js
 * @description What an inspector should look at in each photo of the first appraisal, and which of
 * the customer's comments belong beside it. These are pointers for a person, never a verdict.
 */

import { CPO_CRITERIA } from '../../inspections/domain/criteria.js';

const [FRAME_AND_BODY, FLOOD, ENGINE, ODOMETER, ELECTRICAL] = CPO_CRITERIA.map(({ label }) => label);
const FRAME = 'Khung gầm';
const BODY = 'Thân vỏ';
const guide = (lookFor, comments = []) => Object.freeze({
  lookFor: Object.freeze(lookFor),
  // Forms sent before frame and body were split hold one comment for both.
  comments: Object.freeze(comments.some(label => label === FRAME || label === BODY) ? [...comments, FRAME_AND_BODY] : comments),
});

const SIDE = guide([
  'Màu và độ bóng giữa các tấm có lệch nhau không', 'Khe cửa có đều không', 'Vết móp, gỉ ở hốc bánh và bậc cửa',
], [BODY]);

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-140
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-145
 */
const PHOTO_GUIDE = Object.freeze({
  photo_front: guide([
    'Màu sơn capô, cản và tai xe có lệch nhau không', 'Khe hở capô và đèn có đều không', 'Đèn hai bên có cũ mới khác nhau không',
  ], [BODY]),
  photo_rear: guide([
    'Màu sơn cốp và cản có lệch nhau không', 'Khe hở cốp có đều không', 'Cụm đèn hậu hai bên có giống nhau không',
  ], [BODY]),
  photo_left: SIDE,
  photo_right: SIDE,
  photo_engine_bay: guide([
    'Ốc và khung hai bên có dấu tháo, hàn hoặc sơn lại không', 'Vết dầu', 'Bùn đọng ở góc, giắc điện',
  ], [ENGINE, FLOOD]),
  photo_dashboard: guide([
    'Số km có khớp số khách khai không', 'Đèn báo lỗi còn sáng khi máy đang nổ không',
  ], [ODOMETER, ELECTRICAL]),
  photo_cabin: guide([
    'Vô lăng, ghế, cần số mòn có hợp số km không', 'Nội thất có mới lạ so với tuổi xe không',
  ], [ODOMETER, ELECTRICAL]),
  photo_driver_floor: guide(['Gỉ ở ốc và ray ghế', 'Vết nước, bùn', 'Thảm mới khác màu'], [FLOOD]),
  photo_door_frame: guide([
    'Mối hàn, keo và sơn có đều không', 'Ốc bản lề có dấu vặn không', 'Gỉ hoặc phồng sơn',
  ], [FRAME, BODY]),
  photo_trunk_floor: guide([
    'Sàn có nhăn, hàn hoặc sơn lại không', 'Gỉ và vết nước ở hốc bánh dự phòng',
  ], [FRAME, FLOOD]),
  photo_damage: guide(['Mức độ và vị trí', 'Có chạm tới khung hoặc lộ kim loại không'], [BODY]),
  photo_rear_seats: guide(['Rách, ố, vết nước', 'Sàn sau'], [FLOOD]),
  photo_seat_belt: guide(['Vệt nước hoặc bùn ở cuối dây', 'Dây có mới khác tuổi xe không'], [FLOOD]),
  photo_under_dashboard: guide(['Gỉ, bùn', 'Giắc điện có bị nối lại không'], [FLOOD, ELECTRICAL]),
  photo_underbody: guide(['Vết hàn, móp, gỉ nặng', 'Vết dầu chảy'], [FRAME, ENGINE]),
  photo_tires: guide(['Gai còn sâu không', 'Mòn lệch', 'Nứt hông lốp']),
  photo_inspection_sticker: guide(['Còn hạn không', 'Có khớp với xe không']),
  photo_service_history: guide(['Ngày và số km có tăng đều, hợp với số km khách khai không'], [ODOMETER, ENGINE]),
});
const OTHER = guide(['Tình trạng bộ phận khách muốn cho xem']);

export const photoGuideOf = itemId => PHOTO_GUIDE[itemId] ?? OTHER;

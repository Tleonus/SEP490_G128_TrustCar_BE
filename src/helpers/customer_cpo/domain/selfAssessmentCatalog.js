/**
 * @file helpers/customer_cpo/domain/selfAssessmentCatalog.js
 * @description How a customer can check each showroom criterion, and the numbered places for
 * criteria and photos the customer names. None of these answers is ever scored or priced.
 */

import { QuestionType } from '../../inspections/domain/formDefinition.js';

const { TEXT, SINGLE_CHOICE, IMAGE } = QuestionType;
const NAME_LENGTH = 80;
const NOTE_LENGTH = 500;
const OTHER_PHOTOS_PER_PART = 2;
const SLOTS = Object.freeze([1, 2, 3, 4, 5]);

export const FieldGroup = Object.freeze({
  VEHICLE: 'VEHICLE', SELF: 'SELF', SELF_OTHER: 'SELF_OTHER', PHOTO_OTHER: 'PHOTO_OTHER',
});

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-128 */
const CRITERION_GUIDANCE = Object.freeze({
  G1_BODY_FRAME: 'Nhìn khe hở giữa cửa, nắp capô, cốp có đều hai bên không. So màu sơn các tấm dưới nắng. Xem ốc bản lề có dấu vặn. Ghi chỗ đã sơn lại hoặc từng va chạm.',
  G2_FLOOD: 'Nhấc thảm sàn, kéo hết dây an toàn, mở hốc bánh dự phòng. Tìm bùn, vệt nước, gỉ sét và mùi ẩm mốc.',
  G3_ENGINE_GEARBOX: 'Nổ máy lúc nguội, nghe tiếng gõ lạ, xem khói xả và vết rò dầu. Chạy thử xem sang số có giật không. Ghi phần đã sửa lớn. Xe điện: xem cảnh báo pin, mô tơ và quãng đường khi sạc đầy; không chạm dây màu cam.',
  G4_ODOMETER: 'So số km trên đồng hồ với sổ hoặc hóa đơn bảo dưỡng. Ghi lần bảo dưỡng gần nhất và số km khi đó.',
  G5_ELECTRICAL_SAFETY: 'Bật khóa điện, xem còn đèn cảnh báo ABS, túi khí hoặc động cơ không. Thử điều hòa, kính, đèn, còi, camera và màn hình.',
});

const text = (id, label, maxLength, extra) => Object.freeze({
  id, label, type: TEXT, required: false, config: Object.freeze({ maxLength }), ...extra,
});

/**
 * Makes one configured criterion question optional, explains it, and adds a place for a comment.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-127
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-128
 */
export function describeCriterion(field, criterion) {
  const guidance = CRITERION_GUIDANCE[criterion];
  return [
    { ...field, required: false, group: FieldGroup.SELF, part: 'result', ...(guidance ? { guidance } : {}) },
    text(`note_${field.id}`, `Ý kiến: ${field.label}`, NOTE_LENGTH, {
      group: FieldGroup.SELF, part: 'note', about: field.id,
    }),
  ];
}

const RATINGS = Object.freeze([['GOOD', 'Tốt'], ['PROBLEM', 'Có vấn đề'], ['UNKNOWN', 'Không rõ']]
  .map(([id, label]) => Object.freeze({ id, label })));

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-129 */
export const OTHER_CRITERIA = Object.freeze(SLOTS.flatMap(slot => {
  const place = part => ({ group: FieldGroup.SELF_OTHER, slot, part });
  return [
    text(`other_criterion_${slot}_name`, `Tiêu chí khác ${slot}`, NAME_LENGTH, place('name')),
    Object.freeze({
      id: `other_criterion_${slot}_result`, label: `Tiêu chí khác ${slot}: mức đánh giá`, type: SINGLE_CHOICE,
      required: false, config: Object.freeze({ options: RATINGS }), ...place('result'),
    }),
    text(`other_criterion_${slot}_note`, `Tiêu chí khác ${slot}: ý kiến`, NOTE_LENGTH, place('note')),
  ];
}));

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-131 */
export const OTHER_PHOTOS = Object.freeze(SLOTS.flatMap(slot => {
  const place = part => ({ group: FieldGroup.PHOTO_OTHER, slot, part });
  return [
    text(`photo_other_${slot}_name`, `Bộ phận khác ${slot}`, NAME_LENGTH, place('name')),
    Object.freeze({
      id: `photo_other_${slot}`, label: `Ảnh bộ phận khác ${slot}`, type: IMAGE, required: false,
      config: Object.freeze({ minCount: 0, maxCount: OTHER_PHOTOS_PER_PART }),
      guidance: 'Chụp rõ bộ phận, thấy cả phần xung quanh để biết vị trí. Không để lộ giấy tờ cá nhân.',
      illustration: 'other', ...place('photos'),
    }),
  ];
}));

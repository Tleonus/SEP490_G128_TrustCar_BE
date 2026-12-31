/**
 * @file helpers/customer_cpo/domain/selfAssessmentCatalog.js
 * @description How a customer can check each showroom criterion, and the numbered places for
 * criteria and photos the customer names. None of these answers is ever scored or priced.
 */

import { QuestionType } from '../../inspections/domain/formDefinition.js';

const { TEXT, SINGLE_CHOICE, IMAGE } = QuestionType;
const NAME_LENGTH = 80;
const NOTE_LENGTH = 500;
const PHOTO_NOTE_LENGTH = 300;
const OTHER_PHOTOS_PER_PART = 2;
const SLOTS = Object.freeze([1, 2, 3, 4, 5]);

export const FieldGroup = Object.freeze({
  VEHICLE: 'VEHICLE', SELF: 'SELF', SELF_OTHER: 'SELF_OTHER', PHOTO_OTHER: 'PHOTO_OTHER', PHOTO: 'PHOTO',
});

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-128 */
const CRITERION_GUIDANCE = Object.freeze({
  G2_FLOOD: 'Nhấc thảm sàn, kéo hết dây an toàn, mở hốc bánh dự phòng. Tìm bùn, vệt nước, gỉ sét và mùi ẩm mốc.',
  G3_ENGINE_GEARBOX: 'Nổ máy lúc nguội, nghe tiếng gõ lạ, xem khói xả và vết rò dầu. Chạy thử xem sang số có giật không. Ghi phần đã sửa lớn. Xe điện: xem cảnh báo pin, mô tơ và quãng đường khi sạc đầy; không chạm dây màu cam.',
  G4_ODOMETER: 'So số km trên đồng hồ với sổ hoặc hóa đơn bảo dưỡng. Ghi lần bảo dưỡng gần nhất và số km khi đó.',
  G5_ELECTRICAL_SAFETY: 'Bật khóa điện, xem còn đèn cảnh báo ABS, túi khí hoặc động cơ không. Thử điều hòa, kính, đèn, còi, camera và màn hình.',
});

const text = (id, label, maxLength, extra) => Object.freeze({
  id, label, type: TEXT, required: false, config: Object.freeze({ maxLength }), ...extra,
});

/** The showroom scores frame and body together; the customer describes them separately. */
const FRAME_AND_BODY = Object.freeze([
  Object.freeze({
    suffix: '', label: 'Khung gầm',
    guidance: 'Nhìn gầm xe và khoang máy tìm chỗ hàn lại, móp hoặc gỉ. Lái thử xem xe có lệch lái không. Ghi lần va chạm hoặc sửa khung nếu có.',
  }),
  Object.freeze({
    suffix: '_body', label: 'Thân vỏ',
    guidance: 'Nhìn khe hở giữa cửa, nắp capô, cốp có đều hai bên không. So màu sơn các tấm dưới nắng. Xem ốc bản lề có dấu vặn. Ghi chỗ trầy, móp hoặc đã sơn lại.',
  }),
]);

/** Every comment id a configured criterion can take, so the configuration cannot reuse one. */
export const commentIdsOf = fieldId => FRAME_AND_BODY.map(({ suffix }) => `note_${fieldId}${suffix}`);

/**
 * Turns one configured criterion question into comments with instructions. The rating is no longer
 * asked: it stays only so that forms sent earlier can still be read.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-127
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-128
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-135
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-136
 */
export function describeCriterion(field, criterion) {
  const items = criterion === 'G1_BODY_FRAME'
    ? FRAME_AND_BODY
    : [{ suffix: '', label: field.label, guidance: CRITERION_GUIDANCE[criterion] }];
  return [
    { ...field, required: false, retired: true, group: FieldGroup.SELF, part: 'result' },
    ...items.map(({ suffix, label, guidance }) => text(`note_${field.id}${suffix}`, label, NOTE_LENGTH, {
      group: FieldGroup.SELF, part: 'note', about: field.id, ...(guidance ? { guidance } : {}),
    })),
  ];
}

/** Ratings of forms sent before comments replaced them. */
const RATINGS = Object.freeze([['GOOD', 'Tốt'], ['PROBLEM', 'Có vấn đề'], ['UNKNOWN', 'Không rõ']]
  .map(([id, label]) => Object.freeze({ id, label })));

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-129 */
export const OTHER_CRITERIA = Object.freeze(SLOTS.flatMap(slot => {
  const place = part => ({ group: FieldGroup.SELF_OTHER, slot, part });
  return [
    text(`other_criterion_${slot}_name`, `Tiêu chí khác ${slot}`, NAME_LENGTH, place('name')),
    Object.freeze({
      id: `other_criterion_${slot}_result`, label: `Tiêu chí khác ${slot}: mức đánh giá`, type: SINGLE_CHOICE,
      required: false, retired: true, config: Object.freeze({ options: RATINGS }), ...place('result'),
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
    text(`note_photo_other_${slot}`, `Ghi chú ảnh bộ phận khác ${slot}`, PHOTO_NOTE_LENGTH, { ...place('note'), about: `photo_other_${slot}` }),
  ];
}));

/**
 * What the customer wants to say about one photo item. Always optional.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-155
 */
export const photoNoteOf = ({ id, label }) => text(`note_${id}`, `Ghi chú ảnh: ${label}`, PHOTO_NOTE_LENGTH, {
  group: FieldGroup.PHOTO, part: 'note', about: id,
});

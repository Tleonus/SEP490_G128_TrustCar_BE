/**
 * @file helpers/customer_cpo/domain/photoCatalog.js
 * @description The photos a customer sends for the first assessment. This list is the only
 * source: photo questions in a machine's valuation configuration are ignored. Item ids are
 * stored with saved photos, so they never change; labels and guidance may.
 */

import { QuestionType } from '../../inspections/domain/formDefinition.js';

const { IMAGE } = QuestionType;
const REQUIRED_MAX = 2;

const photo = (id, label, required, maxCount, guidance) => Object.freeze({
  id: `photo_${id}`, label, type: IMAGE, required,
  config: Object.freeze({ minCount: required ? 1 : 0, maxCount }), guidance, illustration: id,
});
const required = (id, label, guidance) => photo(id, label, true, REQUIRED_MAX, guidance);
const optional = (id, label, maxCount, guidance) => photo(id, label, false, maxCount, guidance);

/**
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-034
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-035
 */
export const PHOTO_CATALOG = Object.freeze([
  required('front', 'Đầu xe', 'Đứng cách đầu xe 2–3 m, máy ngang tầm đèn pha. Lấy trọn đầu xe và biển số.'),
  required('rear', 'Đuôi xe', 'Đứng cách đuôi xe 2–3 m, đóng kín cốp. Lấy trọn đuôi xe và biển số.'),
  required('left', 'Bên trái xe', 'Đóng hết cửa, đứng cách 3–4 m, chụp ngang. Lấy đủ từ đầu đến đuôi.'),
  required('right', 'Bên phải xe', 'Đóng hết cửa, đứng cách 3–4 m, chụp ngang. Lấy đủ từ đầu đến đuôi.'),
  required('engine_bay', 'Khoang máy', 'Tắt máy, chờ nguội, mở nắp capô. Đứng chính diện, chụp từ trên xuống, lấy đủ hai góc trong cùng. Xe điện: chụp khoang trước, không chạm dây màu cam.'),
  required('dashboard', 'Bảng đồng hồ', 'Đỗ xe, về số P hoặc N, kéo phanh tay rồi nổ máy. Chờ khoảng 10 giây, chụp rõ số km và các đèn đang sáng.'),
  required('cabin', 'Khoang lái và ghế trước', 'Mở cửa bên lái, đứng ngoài chụp vào. Lấy đủ vô lăng, màn hình và hai ghế trước.'),
  required('driver_floor', 'Sàn và chân ghế lái', 'Đẩy ghế lái ra sau, nhấc thảm rời lên, bật đèn flash. Lấy rõ mặt sàn, ốc và ray ghế.'),
  required('door_frame', 'Khung cửa bên lái', 'Mở hết cửa bên lái, chụp phần khung cửa, bản lề và chốt khóa.'),
  required('trunk_floor', 'Sàn cốp', 'Dọn trống cốp, nhấc tấm lót lên, bật đèn flash. Lấy rõ mặt sàn và hốc để đồ bên dưới.'),
  optional('damage', 'Chỗ trầy, móp hoặc hư hỏng', 5, 'Mỗi chỗ một ảnh, đứng cách khoảng 50 cm, thấy cả phần xung quanh để biết vị trí.'),
  optional('rear_seats', 'Hàng ghế sau', 2, 'Mở cửa sau, đứng ngoài chụp vào, lấy đủ ghế và sàn.'),
  optional('seat_belt', 'Dây an toàn', 2, 'Kéo hết dây ghế lái ra, chụp rõ phần cuối dây.'),
  optional('under_dashboard', 'Dưới táp-lô', 2, 'Tắt máy, bật đèn flash, đưa điện thoại xuống dưới vô lăng chụp lên.'),
  optional('underbody', 'Gầm xe', 2, 'Đỗ xe chỗ phẳng, tắt máy. Đứng bên ngoài, hạ điện thoại sát đất rồi chụp vào. Không chui xuống gầm, không tự kích xe.'),
  optional('tires', 'Lốp xe', 4, 'Mỗi bánh một ảnh, thấy rõ gai lốp.'),
  optional('inspection_sticker', 'Tem đăng kiểm', 1, 'Chụp tem trên kính lái, thấy rõ ngày hết hạn.'),
  optional('service_history', 'Lịch sử bảo dưỡng', 5, 'Chụp trang có ngày và số km. Che tên, số điện thoại và địa chỉ.'),
]);

const catalogIds = new Set(PHOTO_CATALOG.map(({ id }) => id));
const labels = new Map(PHOTO_CATALOG.map(({ id, label }) => [id, label]));
const withoutImages = fields => (Array.isArray(fields) ? fields.filter(field => field?.type !== IMAGE) : fields);

/**
 * Replaces the photo questions of one configured policy with the catalog.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-042
 */
export function withPhotoCatalog(policy) {
  const fields = withoutImages(policy?.fields);
  return {
    ...policy,
    fields: Array.isArray(fields) ? [...fields, ...PHOTO_CATALOG] : fields,
    valuationFields: withoutImages(policy?.valuationFields),
  };
}

/**
 * Names what a configuration must fix before its photo rules can be used. Never returns
 * configured values, so the result is safe to log.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-043
 */
export function photoConfigProblems(config) {
  const policies = Array.isArray(config?.policies) ? config.policies : [];
  return policies.flatMap(policy => {
    const where = `${policy?.templateKey} (mẫu ${policy?.revision})`;
    const unknown = Object.entries(policy?.criteria ?? {})
      .filter(([, rule]) => rule?.verification === 'EVIDENCE' && !catalogIds.has(rule.evidenceField))
      .map(([criterion]) => `${where}: tiêu chí ${criterion} trỏ tới mục ảnh không có trong danh mục`);
    const clashes = [policy?.fields, policy?.valuationFields].flatMap(fields => withoutImages(fields) ?? [])
      .filter(field => catalogIds.has(field?.id))
      .map(({ id }) => `${where}: câu hỏi ${id} trùng mã với một mục ảnh`);
    return [...unknown, ...new Set(clashes)];
  });
}

/**
 * Required items without a photo that was uploaded for that same item.
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-037
 * @ears .sdd/features/used-car-consignment/SPEC.md#REQ-038
 */
export function missingPhotoIds(answers, evidence = []) {
  const uploadedFor = new Map(evidence.map(({ id, fieldId }) => [id, fieldId]));
  return PHOTO_CATALOG.filter(item => {
    const ids = answers?.[item.id];
    return item.required && !(Array.isArray(ids) && ids.some(id => uploadedFor.get(id) === item.id));
  }).map(({ id }) => id);
}

/**
 * Drafts started before the catalog may hold photos of questions that no longer exist.
 * They are left out so the rest of the draft can still be saved and submitted.
 */
export function withoutRetiredPhotos(answers, evidence, fields) {
  const current = new Set(fields.map(({ id }) => id));
  const retired = new Set((evidence ?? []).map(({ fieldId }) => fieldId).filter(id => !current.has(id)));
  return Object.fromEntries(Object.entries(answers).filter(([id]) => !retired.has(id)));
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-036 */
export function photosRequiredError(missingIds) {
  return Object.assign(new Error('Còn thiếu ảnh bắt buộc.'), {
    code: 'ASSESSMENT_PHOTOS_REQUIRED', statusCode: 422,
    errors: missingIds.map(id => ({ field: id, message: `Thiếu ảnh: ${labels.get(id) ?? id}` })),
  });
}

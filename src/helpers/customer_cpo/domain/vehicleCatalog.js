/**
 * @file helpers/customer_cpo/domain/vehicleCatalog.js
 * @description Questions about the car itself, on top of the make, model, year and mileage that
 * the valuation configuration defines. Ids are stored with saved answers, so they never change.
 */

import { QuestionType } from '../../inspections/domain/formDefinition.js';

const { TEXT, NUMBER, SINGLE_CHOICE } = QuestionType;

export const VEHICLE_TYPE_FIELD = 'vehicle_type';
export const VehicleType = Object.freeze({
  GASOLINE: 'GASOLINE', DIESEL: 'DIESEL', HYBRID: 'HYBRID', ELECTRIC: 'ELECTRIC',
});

const { GASOLINE, DIESEL, HYBRID, ELECTRIC } = VehicleType;
const WITH_ENGINE = Object.freeze([GASOLINE, DIESEL, HYBRID]);
const WITH_BATTERY = Object.freeze([ELECTRIC, HYBRID]);
const UNKNOWN = ['UNKNOWN', 'Không rõ'];

const question = (id, label, type, config, { required = false, appliesTo } = {}) => Object.freeze({
  id: `vehicle_${id}`, label, type, required, config: Object.freeze(config), group: 'VEHICLE',
  ...(appliesTo ? { appliesTo } : {}),
});
const choice = (id, label, options, rules) => question(id, label, SINGLE_CHOICE, {
  options: Object.freeze(options.map(([key, name]) => Object.freeze({ id: key, label: name }))),
}, rules);
const suggested = (id, label, suggestions, rules) => (
  question(id, label, TEXT, { maxLength: 60, suggestions: Object.freeze(suggestions) }, rules)
);
const number = (id, label, min, max, unit, rules, integer = true) => (
  question(id, label, NUMBER, { min, max, integer, unit }, rules)
);

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-123 */
export const VEHICLE_TYPE_QUESTION = choice('type', 'Loại xe', [
  [GASOLINE, 'Xăng'], [DIESEL, 'Dầu'], [HYBRID, 'Hybrid'], [ELECTRIC, 'Điện'],
], { required: true });

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-122 */
export const VEHICLE_CATALOG = Object.freeze([
  suggested('body_type', 'Kiểu dáng',
    ['Sedan', 'SUV', 'Crossover', 'Hatchback', 'MPV', 'Bán tải', 'Coupe', 'Mui trần'], { required: true }),
  suggested('color', 'Màu sơn',
    ['Trắng', 'Đen', 'Bạc', 'Xám', 'Đỏ', 'Xanh dương', 'Xanh lá', 'Nâu', 'Vàng cát', 'Cam'], { required: true }),
  choice('transmission', 'Hộp số', [
    ['AUTOMATIC', 'Số tự động'], ['MANUAL', 'Số sàn'], ['CVT', 'CVT'], ['DCT', 'Ly hợp kép'], UNKNOWN,
  ], { required: true, appliesTo: WITH_ENGINE }),
  choice('battery_ownership', 'Pin', [['OWNED', 'Pin kèm xe'], ['RENTED', 'Thuê pin'], UNKNOWN],
    { required: true, appliesTo: Object.freeze([ELECTRIC]) }),
  number('engine_litres', 'Dung tích động cơ', 0.6, 8, 'lít', { appliesTo: WITH_ENGINE }, false),
  choice('hybrid_kind', 'Kiểu hybrid', [['SELF_CHARGING', 'Tự sạc'], ['PLUG_IN', 'Sạc điện ngoài'], UNKNOWN],
    { appliesTo: Object.freeze([HYBRID]) }),
  number('battery_kwh', 'Dung lượng pin', 1, 200, 'kWh', { appliesTo: WITH_BATTERY }, false),
  number('battery_health', 'Tình trạng pin', 1, 100, '%', { appliesTo: WITH_BATTERY }),
  number('range_km', 'Quãng đường mỗi lần sạc đầy', 50, 1000, 'km', { appliesTo: Object.freeze([ELECTRIC]) }),
  choice('charger', 'Bộ sạc đi kèm', [['YES', 'Có'], ['NO', 'Không']], { appliesTo: Object.freeze([ELECTRIC]) }),
  suggested('interior_color', 'Màu nội thất', ['Đen', 'Be', 'Nâu', 'Xám', 'Đỏ', 'Trắng']),
  number('seats', 'Số chỗ', 2, 16, 'chỗ'),
  choice('drive', 'Dẫn động', [['FWD', 'Cầu trước'], ['RWD', 'Cầu sau'], ['AWD', 'Hai cầu'], UNKNOWN]),
  choice('origin', 'Xuất xứ', [['LOCAL', 'Lắp ráp trong nước'], ['IMPORTED', 'Nhập khẩu'], UNKNOWN]),
  choice('owners', 'Số đời chủ', [['ONE', '1'], ['TWO', '2'], ['MORE', '3 trở lên'], UNKNOWN]),
  choice('inspection_expiry', 'Hạn đăng kiểm', [
    ['OVER_6_MONTHS', 'Còn trên 6 tháng'], ['UNDER_6_MONTHS', 'Còn dưới 6 tháng'], ['EXPIRED', 'Đã hết hạn'], UNKNOWN,
  ]),
  choice('maintenance', 'Bảo dưỡng', [
    ['DEALER', 'Đều tại hãng'], ['GARAGE', 'Đều ở gara ngoài'], ['IRREGULAR', 'Không đều'], UNKNOWN,
  ]),
  choice('mortgaged', 'Đang thế chấp ngân hàng', [['NO', 'Không'], ['YES', 'Có']]),
  question('province', 'Tỉnh, thành đăng ký xe', TEXT, { maxLength: 60 }),
  question('extras', 'Đồ lắp thêm, thông tin khác', TEXT, { maxLength: 500 }),
]);

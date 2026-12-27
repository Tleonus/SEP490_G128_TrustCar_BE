/**
 * @file check-photo-config.js
 * @description Checks that the valuation configuration of this machine works with the shared
 * photo catalog. Run it before starting a backend that contains the catalog.
 *
 * Usage: npm run check:photo-config
 *
 * It reads TRUSTCAR_CPO_VALUATION_POLICY_JSON only, connects to nothing and writes nothing.
 * Configured values are never printed: only template keys, criterion names and question ids.
 *
 * Exit codes: 0 usable, 1 must be fixed.
 *
 * Ref: .sdd/features/used-car-consignment/SPEC.md (REQ-043)
 */

import { pathToFileURL } from 'url';
import { PHOTO_CATALOG, photoConfigProblems } from '../src/helpers/customer_cpo/domain/photoCatalog.js';
import { createValuationPolicy } from '../src/helpers/customer_cpo/valuationPolicy.js';

const NAME = 'TRUSTCAR_CPO_VALUATION_POLICY_JSON';

function parse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** @ears .sdd/features/used-car-consignment/SPEC.md#REQ-043 */
export function checkPhotoConfig({ env, log = console.log }) {
  if (!env[NAME]?.trim()) {
    log(`Chưa có ${NAME}. Trang /ban-xe sẽ báo chưa sẵn sàng.`);
    return { exitCode: 1 };
  }
  const config = parse(env[NAME]);
  if (!config) {
    log(`${NAME} không phải JSON hợp lệ.`);
    return { exitCode: 1 };
  }
  const problems = photoConfigProblems(config);
  if (problems.length > 0) {
    log('Cần sửa cấu hình ảnh:');
    problems.forEach(problem => log(`- ${problem}`));
    log('Đặt evidenceField thành một trong các mã sau:');
    PHOTO_CATALOG.forEach(({ id, label, required }) => log(`  ${id}: ${label}${required ? '' : ' (tự chọn)'}`));
    return { exitCode: 1 };
  }
  try {
    createValuationPolicy({ config });
  } catch {
    log('Phần ảnh đúng, nhưng cấu hình định giá còn sai ở chỗ khác.');
    return { exitCode: 1 };
  }
  log('Cấu hình ảnh dùng được.');
  return { exitCode: 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await import('dotenv/config');
  process.exitCode = checkPhotoConfig({ env: process.env }).exitCode;
}

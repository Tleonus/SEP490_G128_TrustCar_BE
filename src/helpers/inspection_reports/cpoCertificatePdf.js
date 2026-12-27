/**
 * @file helpers/inspection_reports/cpoCertificatePdf.js
 * @description Renders the public CPO inspection report (SPEC KAN-15 §5, built by
 * inspectionReportMapper) as an A4 certificate with a QR code. Long notes continue
 * on another page rather than overlapping the verification block.
 *
 * The page uses miniPdf with embedded Noto Sans fonts to preserve Vietnamese
 * accents in both rendered and extracted text. The QR matrix comes from qrMatrix.
 *
 * The QR points at the public car page (`{FRONTEND_URL}/xe/{idOrCode}`), the same
 * target the front-end QR uses, so scanning it opens the live certificate.
 */

import { createPdf } from '../../utils/miniPdf.js';
import { makeQrMatrix } from '../../utils/qrMatrix.js';
import { ReportLevel } from './inspectionReportMapper.js';

const NAVY = [0.07, 0.16, 0.34];
const GOLD = [0.72, 0.56, 0.2];
const GREEN = [0.13, 0.55, 0.13];
const RED = [0.7, 0.13, 0.13];
const INK = [0.13, 0.15, 0.18];
const MUTED = [0.4, 0.43, 0.48];
const LINE = [0.82, 0.84, 0.86];
const LIGHT = [0.95, 0.96, 0.97];

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 40;
const CONTENT_W = PAGE_W - MARGIN * 2;

const FRONTEND_URL = () => (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');

/** Public page the certificate QR opens. Mirrors the front-end `buildPublicCarUrl`. */
export const certificateQrTarget = (idOrCode) => `${FRONTEND_URL()}/xe/${encodeURIComponent(idOrCode)}`;

const formatDate = (iso) => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
};

const formatNumber = (n) => (typeof n === 'number' ? n.toLocaleString('vi-VN') : null);

/** Draws the QR matrix as filled squares inside a frame. */
const drawQr = (pdf, matrix, x, y, moduleSize) => {
  const { size } = matrix;
  const quiet = moduleSize;
  const side = (size + 2) * moduleSize;
  pdf.rect(x, y, side, side, [1, 1, 1]);
  pdf.strokeRect(x, y, side, side, LINE, 0.6);
  matrix.modules.forEach((row, r) => row.forEach((dark, c) => {
    if (dark) pdf.rect(x + quiet + c * moduleSize, y + side - quiet - (r + 1) * moduleSize, moduleSize, moduleSize, [0, 0, 0]);
  }));
  return side;
};

/**
 * @param {object} report - public inspection report from `buildPublicReport`
 * @param {{ idOrCode: string }} context - the car id or vehicleCode the QR points at
 * @returns {Buffer} PDF bytes
 */
export const renderCertificatePdf = (report, { idOrCode }) => {
  const pdf = createPdf({ width: PAGE_W, height: PAGE_H, unicode: true });
  const vehicle = report.vehicle || {};
  const matrix = makeQrMatrix(certificateQrTarget(idOrCode), { ecc: 'M' });
  const qrModuleSize = 3;
  const tableFloor = 98 + (matrix.size + 2) * qrModuleSize;

  const ensureSpace = (cursor, needed) => {
    if (cursor - needed >= tableFloor) return cursor;
    pdf.newPage();
    pdf.rect(0, PAGE_H - 40, PAGE_W, 40, NAVY);
    pdf.text(`TRUSTCAR - ${report.certificateId || '-'}`, MARGIN, PAGE_H - 25, {
      fontSize: 11, bold: true, color: [1, 1, 1],
    });
    return PAGE_H - 62;
  };

  // Header band.
  pdf.rect(0, PAGE_H - 78, PAGE_W, 78, NAVY);
  pdf.rect(0, PAGE_H - 82, PAGE_W, 4, GOLD);
  pdf.text('TRUSTCAR', MARGIN, PAGE_H - 38, { fontSize: 20, bold: true, color: [1, 1, 1] });
  pdf.text('XE ĐÃ QUA SỬ DỤNG ĐƯỢC CHỨNG NHẬN', MARGIN, PAGE_H - 58, { fontSize: 9, color: GOLD });
  pdf.text('CHỨNG NHẬN KIỂM ĐỊNH', PAGE_W - MARGIN, PAGE_H - 46, { fontSize: 11, bold: true, color: [1, 1, 1], align: 'right' });

  // Certificate identity.
  let y = PAGE_H - 112;
  pdf.text(`Số chứng nhận: ${report.certificateId || '-'}`, MARGIN, y, { fontSize: 12, bold: true, color: NAVY });
  pdf.text(`Ngày cấp: ${formatDate(report.issuedAt)}`, PAGE_W - MARGIN, y, { fontSize: 10, color: MUTED, align: 'right' });

  // Vehicle block.
  y -= 30;
  const title = [vehicle.make, vehicle.model, vehicle.variant].filter(Boolean).join(' ') || 'Đang cập nhật';
  const titleLines = pdf.wrapText(title, 15, CONTENT_W - 28, true);
  const titleExtra = (titleLines.length - 1) * 18;
  pdf.rect(MARGIN, y - 62 - titleExtra, CONTENT_W, 78 + titleExtra, LIGHT);
  titleLines.forEach((line, index) => {
    pdf.text(line, MARGIN + 14, y - index * 18, { fontSize: 15, bold: true, color: INK });
  });
  const facts = [
    ['Năm sản xuất', vehicle.year],
    ['Màu sắc', vehicle.color],
    ['Số km xác nhận', formatNumber(vehicle.mileage) ? `${formatNumber(vehicle.mileage)} km` : null],
  ].filter(([, value]) => value != null);
  facts.forEach(([label, value], i) => {
    const col = MARGIN + 14 + (i % 3) * 170;
    pdf.text(label, col, y - 24 - titleExtra, { fontSize: 8, color: MUTED });
    pdf.text(String(value), col, y - 38 - titleExtra, { fontSize: 11, bold: true, color: INK });
  });

  // Criteria table.
  y -= 96 + titleExtra;
  pdf.text('KẾT QUẢ KIỂM ĐỊNH', MARGIN, y, { fontSize: 10, bold: true, color: NAVY });
  y -= 8;
  pdf.line(MARGIN, y, PAGE_W - MARGIN, y, GOLD, 1);
  y -= 20;

  const groups = report.groups || [];
  groups.forEach((group, index) => {
    const lines = pdf.wrapText(group.label || group.key, 10, CONTENT_W - 125);
    const rowH = 26 + (lines.length - 1) * 12;
    y = ensureSpace(y, rowH);
    if (index % 2 === 0) pdf.rect(MARGIN, y + 19 - rowH, CONTENT_W, rowH, LIGHT);
    pdf.text(String(index + 1).padStart(2, '0'), MARGIN + 10, y, { fontSize: 10, bold: true, color: GOLD });
    lines.forEach((line, i) => pdf.text(line, MARGIN + 36, y - i * 12, { fontSize: 10, color: INK }));
    const verdict = group.passed ? 'ĐẠT' : 'KHÔNG ĐẠT';
    pdf.text(verdict, PAGE_W - MARGIN - 12, y, { fontSize: 10, bold: true, color: group.passed ? GREEN : RED, align: 'right' });
    y -= rowH;
  });

  // Keep the fixed verification area clear, including when defect locations are long.
  const ensureTextRoom = (lineHeight) => {
    if (y - lineHeight >= 230) return;
    pdf.text('Nội dung tiếp theo ở trang sau.', MARGIN, 210, { fontSize: 8, color: MUTED });
    pdf.newPage();
    pdf.rect(0, PAGE_H - 78, PAGE_W, 78, NAVY);
    pdf.rect(0, PAGE_H - 82, PAGE_W, 4, GOLD);
    pdf.text('TRUSTCAR', MARGIN, PAGE_H - 38, { fontSize: 20, bold: true, color: [1, 1, 1] });
    pdf.text('CHỨNG NHẬN KIỂM ĐỊNH - TIẾP THEO', MARGIN, PAGE_H - 58, { fontSize: 9, color: [1, 1, 1] });
    pdf.text(`Số chứng nhận: ${report.certificateId || '-'}`, MARGIN, PAGE_H - 112, { fontSize: 12, bold: true, color: NAVY });
    y = PAGE_H - 145;
  };

  // Minor defects, FULL reports only.
  if (report.level === ReportLevel.FULL) {
    const defects = groups.flatMap((g) => g.minorDefects || []).slice(0, 6);
    y = ensureSpace(y, 34 + Math.max(defects.length, 1) * 16);
    y -= 12;
    pdf.text('KHUYẾT ĐIỂM NHỎ', MARGIN, y, { fontSize: 10, bold: true, color: NAVY });
    y -= 16;
    if (!defects.length) {
      pdf.text('Không ghi nhận khuyết điểm nhỏ.', MARGIN, y, { fontSize: 9, color: MUTED });
      y -= 16;
    } else {
      defects.forEach((d) => {
        const line = `- ${d.label}${d.location ? ` (${d.location})` : ''}`;
        pdf.wrapText(line, 9, CONTENT_W).forEach((part) => {
          ensureTextRoom(14);
          pdf.text(part, MARGIN, y, { fontSize: 9, color: INK });
          y -= 14;
        });
      });
    }
  }

  // Scope note.
  const scopeLines = pdf.wrapText(report.scopeNote || '', 8, CONTENT_W);
  y = ensureSpace(y, 8 + scopeLines.length * 11);
  y -= 8;
  scopeLines.forEach((line) => {
    ensureTextRoom(11);
    pdf.text(line, MARGIN, y, { fontSize: 8, color: MUTED });
    y -= 11;
  });

  // QR block, bottom-right.
  const qrX = PAGE_W - MARGIN - 150;
  const qrSide = drawQr(pdf, matrix, qrX, 78, qrModuleSize);
  pdf.text('Quét mã để xem chứng nhận gốc', qrX + qrSide / 2, 66, { fontSize: 7, color: MUTED, align: 'center' });

  // Footer: level, inspector, disclaimer.
  pdf.line(MARGIN, 56, PAGE_W - MARGIN - qrSide - 16, 56, LINE, 0.5);
  const levelLabel = report.level === ReportLevel.FULL ? 'Biên bản đầy đủ' : 'Biên bản rút gọn';
  pdf.text(levelLabel, MARGIN, 40, { fontSize: 9, bold: true, color: NAVY });
  pdf.text(`Người kiểm định: ${report.inspector || 'Đang cập nhật'}`, MARGIN, 26, { fontSize: 8, color: MUTED });
  const disclaimer = 'Tài liệu này được phát hành tự động. Giá trị xác thực nằm ở bản gốc trên hệ thống TrustCar.';
  if (pdf.textWidth(disclaimer, 7) < CONTENT_W) pdf.text(disclaimer, MARGIN, 12, { fontSize: 7, color: MUTED });

  return pdf.toBuffer();
};

export default { renderCertificatePdf, certificateQrTarget };

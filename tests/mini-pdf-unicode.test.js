import { createPdf } from '../src/utils/miniPdf.js';
import { pdfText } from './helpers/pdfText.js';

describe('Unicode PDF text', () => {
  test('embeds regular/bold fonts and preserves Vietnamese including decomposed accents', () => {
    const pdf = createPdf({ unicode: true });
    const text = 'Chứng nhận kiểm định: Đỏ, Trắng, Nguyễn Thị Hồng, ĐẶNG VĂN AN';
    pdf.text(text.normalize('NFD'), 40, 780);
    pdf.text('ĐẠT - KHÔNG ĐẠT', 40, 750, { bold: true });
    pdf.newPage();
    pdf.text('Phạm vi kiểm tra ngoại quan và vận hành.', 40, 780);
    const buffer = pdf.toBuffer();
    const source = buffer.toString('latin1');
    expect(source).toContain('/FontFile2');
    expect(source).toContain('/ToUnicode');
    expect(source).toContain('/Encoding /Identity-H');
    expect(source).toContain('/Count 2');
    expect(pdfText(buffer)).toContain(text);
    expect(pdfText(buffer)).toContain('ĐẠT - KHÔNG ĐẠT');
    expect(pdfText(buffer)).toContain('Phạm vi kiểm tra ngoại quan và vận hành.');
    const offset = Number(source.match(/startxref\n(\d+)/)[1]);
    expect(source.slice(offset, offset + 4)).toBe('xref');
  });

  test('wrapping preserves accents and uses the embedded font measurements', () => {
    const pdf = createPdf({ unicode: true });
    const text = 'Báo cáo kiểm định xe đã qua sử dụng tại xưởng TrustCar.';
    const lines = pdf.wrapText(text, 10, 120);
    expect(lines.join(' ')).toBe(text);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(pdf.textWidth(line, 10)).toBeLessThanOrEqual(120);
    const unbroken = 'Đ'.repeat(200);
    const parts = pdf.wrapText(unbroken, 10, 120);
    expect(parts.join('')).toBe(unbroken);
    for (const line of parts) expect(pdf.textWidth(line, 10)).toBeLessThanOrEqual(120);
  });
});

/** Embedded Noto Sans TrueType fonts, with real metrics and searchable Unicode text. */
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const fontCache = new Map();
const hex = (value) => value.toString(16).padStart(4, '0').toUpperCase();
const utf16 = (codePoint) => Buffer.from(String.fromCodePoint(codePoint), 'utf16le').swap16().toString('hex').toUpperCase();
const stream = (buffer, extra = '') => `<< /Length ${buffer.length} ${extra} >>\nstream\n${buffer.toString('latin1')}\nendstream`;

const readFont = (bold) => {
  if (fontCache.has(bold)) return fontCache.get(bold);
  const name = bold ? 'NotoSans-Bold' : 'NotoSans';
  const file = readFileSync(new URL(`../assets/fonts/NotoSans-${bold ? 'Bold' : 'Regular'}.ttf`, import.meta.url));
  const tables = {};
  for (let i = 0; i < file.readUInt16BE(4); i += 1) {
    const at = 12 + i * 16;
    tables[file.toString('ascii', at, at + 4)] = file.readUInt32BE(at + 8);
  }
  const units = file.readUInt16BE(tables.head + 18);
  const scale = (value) => Math.round(value * 1000 / units);
  const metrics = file.readUInt16BE(tables.hhea + 34);
  const cmap = tables.cmap;
  const candidates = [];
  for (let i = 0; i < file.readUInt16BE(cmap + 2); i += 1) {
    const at = cmap + 4 + i * 8;
    const platform = file.readUInt16BE(at);
    const encoding = file.readUInt16BE(at + 2);
    const offset = cmap + file.readUInt32BE(at + 4);
    const format = file.readUInt16BE(offset);
    if ((platform === 0 || (platform === 3 && [1, 10].includes(encoding))) && [4, 12].includes(format)) {
      candidates.push({ offset, format });
    }
  }
  candidates.sort((a, b) => b.format - a.format);
  if (!candidates.length) throw new Error(`No Unicode character map in ${name}.`);
  const { offset, format } = candidates[0];
  const glyphs = new Map();
  const glyphFor = (cp) => {
    if (glyphs.has(cp)) return glyphs.get(cp);
    let glyph = 0;
    if (format === 12) {
      let low = 0;
      let high = file.readUInt32BE(offset + 12) - 1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        const at = offset + 16 + mid * 12;
        const start = file.readUInt32BE(at);
        const end = file.readUInt32BE(at + 4);
        if (cp < start) high = mid - 1;
        else if (cp > end) low = mid + 1;
        else { glyph = file.readUInt32BE(at + 8) + cp - start; break; }
      }
    } else if (cp <= 0xffff) {
      const count = file.readUInt16BE(offset + 6) / 2;
      const ends = offset + 14;
      const starts = ends + count * 2 + 2;
      const deltas = starts + count * 2;
      const ranges = deltas + count * 2;
      for (let i = 0; i < count; i += 1) {
        if (cp > file.readUInt16BE(ends + i * 2)) continue;
        const start = file.readUInt16BE(starts + i * 2);
        if (cp < start) break;
        const delta = file.readInt16BE(deltas + i * 2);
        const range = file.readUInt16BE(ranges + i * 2);
        glyph = range ? file.readUInt16BE(ranges + i * 2 + range + (cp - start) * 2) : cp;
        if (!range || glyph) glyph = (glyph + delta) & 0xffff;
        break;
      }
    }
    glyphs.set(cp, glyph);
    return glyph;
  };
  const font = {
    name, glyphFor,
    advance: (glyph) => scale(file.readUInt16BE(tables.hmtx + Math.min(glyph, metrics - 1) * 4)),
    bbox: [36, 38, 40, 42].map((at) => scale(file.readInt16BE(tables.head + at))),
    ascent: scale(file.readInt16BE(tables.hhea + 4)),
    descent: scale(file.readInt16BE(tables.hhea + 6)),
    length: file.length,
    compressed: deflateSync(file),
  };
  fontCache.set(bold, font);
  return font;
};

/** Font state belongs to one PDF; only immutable font data is shared across requests. */
export const createUnicodePdfFonts = () => {
  const cids = new Map();
  return [false, true].map((bold) => {
    const font = readFont(bold);
    const used = new Map();
    return {
      width(text, size) {
        return [...String(text).normalize('NFC')].reduce((sum, ch) => sum + font.advance(font.glyphFor(ch.codePointAt(0))) * size / 1000, 0);
      },
      encode(text) {
        return [...String(text).normalize('NFC')].map((ch) => {
          const cp = ch.codePointAt(0);
          if (!cids.has(cp)) {
            if (cids.size >= 65535) throw new Error('Too many distinct characters in PDF.');
            cids.set(cp, cids.size + 1);
          }
          const cid = cids.get(cp);
          used.set(cid, { cp, glyph: font.glyphFor(cp) });
          return hex(cid);
        }).join('');
      },
      embed(add) {
        const entries = [...used].sort(([a], [b]) => a - b);
        const glyphMap = Buffer.alloc(((entries.at(-1)?.[0] ?? 0) + 1) * 2);
        for (const [cid, { glyph }] of entries) glyphMap.writeUInt16BE(glyph, cid * 2);
        const mappings = [];
        for (let i = 0; i < entries.length; i += 100) {
          const batch = entries.slice(i, i + 100);
          mappings.push(`${batch.length} beginbfchar\n${batch.map(([cid, { cp }]) => `<${hex(cid)}> <${utf16(cp)}>`).join('\n')}\nendbfchar`);
        }
        const cmap = Buffer.from([
          '/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
          '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
          `/CMapName /${font.name}-Unicode def`, '/CMapType 2 def',
          '1 begincodespacerange', '<0000> <FFFF>', 'endcodespacerange',
          ...mappings, 'endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end',
        ].join('\n'), 'ascii');
        const fileId = add(stream(font.compressed, `/Filter /FlateDecode /Length1 ${font.length}`));
        const descriptorId = add(`<< /Type /FontDescriptor /FontName /${font.name} /Flags 32 /FontBBox [${font.bbox.join(' ')}] /ItalicAngle 0 /Ascent ${font.ascent} /Descent ${font.descent} /CapHeight ${font.ascent} /StemV ${bold ? 120 : 80} /FontFile2 ${fileId} 0 R >>`);
        const mapId = add(stream(deflateSync(glyphMap), '/Filter /FlateDecode'));
        const unicodeId = add(stream(cmap));
        const widths = entries.map(([cid, { glyph }]) => `${cid} [${font.advance(glyph)}]`).join(' ');
        const descendantId = add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${font.name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptorId} 0 R /CIDToGIDMap ${mapId} 0 R /DW 0 /W [${widths}] >>`);
        return add(`<< /Type /Font /Subtype /Type0 /BaseFont /${font.name} /Encoding /Identity-H /DescendantFonts [${descendantId} 0 R] /ToUnicode ${unicodeId} 0 R >>`);
      },
    };
  });
};

/** Extracts text from miniPdf's uncompressed text streams and embedded CMaps. */
export const pdfText = (buffer) => {
  const source = buffer.toString('latin1');
  const unicode = new Map();
  for (const block of source.matchAll(/beginbfchar\s*([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([\da-f]+)>\s*<([\da-f]+)>/gi)) {
      unicode.set(pair[1].toUpperCase(), Buffer.from(pair[2], 'hex').swap16().toString('utf16le'));
    }
  }
  return [...source.matchAll(/\(((?:\\.|[^\\)])*)\) Tj|<([\da-f]+)> Tj/gi)].map((match) => {
    if (match[1] !== undefined) return match[1].replace(/\\([()\\])/g, '$1');
    return (match[2].match(/.{4}/g) || []).map((cid) => unicode.get(cid.toUpperCase()) ?? '?').join('');
  }).join('\n');
};

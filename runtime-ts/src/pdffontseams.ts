/**
 * The seam of `pdffonts.ts` (#316, J105-PT69): not compiled, its Python half is an adapter row. A
 * library's codec decodes a text of any length in one call; a loop over its units, compiled, does not.
 *
 * `bytesRepr` is here and not only in `docseams.ts` (J105-PT71): the PDF modules are loaded by
 * `require`, which refuses a graph with a top-level await, and `docseams.ts` has one.
 */

/**
 * CPython's `bytes.fromhex(hex).decode('utf-16-be', 'replace')`, an odd digit counting as the high half
 * of a byte. `hex` holds hex digits and nothing else. Node's decoder puts U+FFFD where CPython's does.
 */
export function utf16Text(hex: string): string {
  const bytes = Buffer.from(hex.length % 2 === 1 ? `${hex}0` : hex, 'hex');
  return UTF16.decode(bytes);
}

const UTF16 = new TextDecoder('utf-16be', { ignoreBOM: true });

function quoteFor(s: string): string {
  return s.includes("'") && !s.includes('"') ? '"' : "'";
}
export function bytesRepr(buf: Uint8Array): string {
  const text = Buffer.from(buf).toString('latin1');
  const quote = quoteFor(text);
  let out = 'b' + quote;
  for (const b of buf) {
    const ch = String.fromCharCode(b);
    if (ch === quote || ch === '\\') out += '\\' + ch;
    else if (b === 0x09) out += '\\t';
    else if (b === 0x0a) out += '\\n';
    else if (b === 0x0d) out += '\\r';
    else if (b >= 0x20 && b < 0x7f) out += ch;
    else out += '\\x' + b.toString(16).padStart(2, '0');
  }
  return out + quote;
}

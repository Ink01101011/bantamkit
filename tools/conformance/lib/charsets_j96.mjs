/**
 * J96-1 (#316 G8 prep): every codec module, through the reader, on both sides.
 *
 * The `charsets` suite pins the single-byte TABLES and ICU's residual on ten CJK codecs. What it
 * did not ask is the question a MIME part asks: handed bytes and a `charset` label, what text
 * does each reader produce? This sweep asks it for EVERY module `CODEC_MODULES` lists (121 on
 * CPython 3.12.13): the reference through `docread._decoded_body` (`ref/charsets_j96_ref.py`),
 * the port through `docread.decodeCharset`, over fifteen fixed byte strings plus, where the
 * codec can encode any of it, a multilingual sample encoded by CPython itself.
 *
 * Every module lands in exactly one of three sets, DECLARED here and never inferred from the run:
 *   - agree: a plain comparison case.
 *   - RULED_ELSEWHERE: a difference the owner already ruled (the CJK residual, iso-2022-jp,
 *     hz, iso-2022-kr, utf-7); a `ruling:` case quoting that ruling, STALE if they agree.
 *   - UNRULED: a difference nobody ruled. A `ruling: UNRULED DIVERGENCE (J96-1)` case, and one
 *     literal per side (`charsets_j96.pins.json`, a digest of the module's answers) so either
 *     side moving is red while the two still differ.
 * `BANTAMKIT_J96_RECORD=1` writes the pins instead of comparing them.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PINS = join(HERE, 'charsets_j96.pins.json');
const REF = join(HERE, '..', 'ref', 'charsets_j96_ref.py');
const UNRULED = 'UNRULED DIVERGENCE (J96-1): not ruled in docs/porting.md and not fixed; ';

/** Fifteen byte strings: the five the charset table pins, escapes, BOMs, and ten seeded ones. */
export function j96Inputs() {
  const inputs = ['80d0e9a4ff', '41421b2442242424221b2842', '7e7b3a4f3a3a7e7d', '2b414f6b2d', '5c75303065395c7864383030', 'fffe4100', '0000feff00000041'];
  let seed = 96;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let k = 0; k < 8; k += 1) {
    const n = 1 + Math.floor(rnd() * 24);
    inputs.push(Buffer.from(Array.from({ length: n }, () => Math.floor(rnd() * 256))).toString('hex'));
  }
  return inputs;
}

const RULED_ELSEWHERE = {
  // The ten codecs `docread.ts` decodes through ICU: the `cjk <codec>` rulings in this suite.
  ...Object.fromEntries(
    ['euc_jp', 'euc_kr', 'cp932', 'gb18030', 'gbk', 'shift_jis', 'big5', 'big5hkscs', 'cp949', 'gb2312'].map((m) => [
      m,
      'the CJK residual ruled above (`ruling: cjk <codec>`): ICU\'s table is not CPython\'s; roadmap row 8 (o).',
    ]),
  ),
  iso2022_jp: 'the iso2022_jp ruling above: ICU\'s JIS X 0208 mapping against CPython\'s.',
  hz: 'docs/porting.md, "hz and iso-2022-kr on Node": no WHATWG decoder, the bytes read as UTF-8 (the `docread` suite\'s hz.eml ruling).',
  iso2022_kr: 'docs/porting.md, "hz and iso-2022-kr on Node" (the `docread` suite\'s iso2022kr.eml ruling).',
  utf_7: 'docs/porting.md, "utf-7 on Node" (the `docread` suite\'s utf7.eml ruling).',
};

const noDecoder = (m, what) =>
  `\`charset=${m}\` (${what}): CPython decodes it; the port has no decoder for the module and reads the bytes as UTF-8 (docread.ts names this set in decodeCharset's docstring, but no ruling row or case existed). J96-1 recommends a ruling like "hz and iso-2022-kr on Node", or a decoder generated from the registry the way charsets.ts is.`;
const iso2022 = (m, what) =>
  `\`charset=${m}\`: the port reads it through ICU's \`iso-2022-jp\`, which knows JIS X 0208 and nothing ${what}; CPython decodes those runs and the port answers U+FFFD and the escape bytes as text. The existing iso2022_jp ruling covers the 0208 table only. J96-1 recommends extending that ruling by name.`;
export const UNRULED_MODULES = {
  johab: noDecoder('johab', 'Korean Johab'),
  cp950: noDecoder('cp950', "Microsoft's Big5, the label Windows writes for Traditional Chinese"),
  euc_jis_2004: noDecoder('euc_jis_2004', 'JIS X 0213'),
  euc_jisx0213: noDecoder('euc_jisx0213', 'JIS X 0213'),
  shift_jis_2004: noDecoder('shift_jis_2004', 'JIS X 0213'),
  shift_jisx0213: noDecoder('shift_jisx0213', 'JIS X 0213'),
  iso2022_jp_1: iso2022('iso2022_jp_1', 'of JIS X 0212'),
  iso2022_jp_2: iso2022('iso2022_jp_2', 'of JIS X 0212, KS X 1001, GB 2312 or the ISO-8859-1/7 single shifts'),
  iso2022_jp_2004: iso2022('iso2022_jp_2004', 'of JIS X 0213'),
  iso2022_jp_3: iso2022('iso2022_jp_3', 'of JIS X 0213'),
  iso2022_jp_ext: iso2022('iso2022_jp_ext', 'of JIS X 0201 katakana or JIS X 0212'),
  unicode_escape: noDecoder('unicode_escape', 'a text codec: `\\u00e9` is é') + ' On the reference an escaped lone surrogate then raises out of `extract` (the `docread` suite pins that file).',
  raw_unicode_escape: noDecoder('raw_unicode_escape', 'a text codec: latin-1 plus `\\uXXXX`'),
  charmap: noDecoder('charmap', 'with no mapping table CPython decodes it as latin-1'),
  punycode:
    '`charset=punycode`: CPython 3.12 decodes the bytes after the last `-` as punycode digits (and the reader\'s 3.12 check falls back to UTF-8 only when they are not ASCII); the port has no decoder and reads every input as UTF-8. The `docread` suite\'s `charset-raises-punycode.eml` agrees only on its own shape. J96-1 recommends the port (UTF-8) as the ruling, since a punycode MIME part is not a thing a writer emits.',
};

const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

/** The sweep's cases. `docread` is the port's dist module; `modules` the port's CODEC_MODULES. */
export function j96CharsetCases(ctx, docread, modules) {
  const inputs = j96Inputs();
  const py = ctx.runPython(REF, { modules, inputs });
  const cases = [];
  const observed = {};
  const pins = existsSync(PINS) ? JSON.parse(readFileSync(PINS, 'utf8')) : {};
  const recording = Boolean(process.env.BANTAMKIT_J96_RECORD);
  for (const m of modules) {
    const corpus = py.samples[m] ? [...inputs, py.samples[m]] : inputs;
    const port = corpus.map((hex) => {
      try {
        return docread.decodeCharset(Buffer.from(hex, 'hex'), m);
      } catch (e) {
        return { raise: e?.name ?? 'Error' };
      }
    });
    const reference = py.answers[m];
    const name = `j96 sweep ${m}: ${corpus.length} byte strings through the reader's charset decode`;
    if (UNRULED_MODULES[m] !== undefined) {
      cases.push({ name: `ruling: ${name}`, kind: 'json', expected: reference, actual: port, ruling: UNRULED + UNRULED_MODULES[m] });
      observed[m] = { python: digest(reference), node: digest(port) };
      for (const side of ['python', 'node']) {
        cases.push({
          name: `j96 sweep ${m}: the ${side === 'python' ? 'reference' : 'port'} answers as pinned (J96-1)`,
          kind: 'string',
          expected: pins[m]?.[side] ?? '<no pin recorded>',
          actual: observed[m][side],
        });
      }
    } else if (RULED_ELSEWHERE[m] !== undefined && JSON.stringify(reference) !== JSON.stringify(port)) {
      cases.push({ name: `ruling: ${name}`, kind: 'json', expected: reference, actual: port, ruling: RULED_ELSEWHERE[m] });
    } else {
      cases.push({ name, kind: 'json', expected: reference, actual: port });
    }
  }
  // A module the port lists and the declared sets do not know is still compared above; a
  // declared module the port no longer lists is a failure, so neither list can rot silently.
  for (const m of Object.keys(UNRULED_MODULES)) {
    if (!modules.includes(m)) cases.push({ name: `j96 sweep: ${m} is still a module the port lists`, kind: 'json', expected: true, actual: false });
  }
  if (recording) writeFileSync(PINS, `${JSON.stringify(observed, null, 1)}\n`);
  const unruled = Object.keys(UNRULED_MODULES).length;
  const note =
    `J96-1 sweep: ${modules.length} modules x ${inputs.length} byte strings (+ a CPython-encoded sample where the codec has one), ` +
    `reference CPython ${py.version}; ${unruled} modules UNRULED and pinned per side${recording ? ' (pins RECORDED, nothing compared)' : ''}`;
  return { cases, note };
}

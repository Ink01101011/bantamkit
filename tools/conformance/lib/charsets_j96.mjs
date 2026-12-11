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
 *   - G8_RULED_DIFFERENT (J98-2): the owner's G8 rulings DC1 / DC2 of 2026-12-10, "no decoder on
 *     Node": always a `ruling:` case, so a run where the two agree is STALE, and (J98-X) one
 *     literal per side in `charsets_j96.pins.json`, so either side moving is red.
 *   - UNRULED: a difference nobody ruled. A `ruling: UNRULED DIVERGENCE (J96-1)` case, and one
 *     literal per side (`charsets_j96.pins.json`, a digest of the module's answers) so either
 *     side moving is red while the two still differ. Empty since J98-2: DC1 / DC2 went to
 *     G8_RULED_DIFFERENT, and DC3-DC5 (`unicode_escape`, `raw_unicode_escape`, `charmap`,
 *     `punycode`, ruled "Node (UTF-8)") are agreeing modules, the reference reading them as UTF-8.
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
  `G8 DC1, owner ruling of 2026-12-10 ("no decoder on Node", ruled different; J98-2): \`charset=${m}\` (${what}): CPython decodes it; the port has no decoder for the module and reads the bytes as UTF-8.`;
const iso2022 = (m, what) =>
  `G8 DC2, owner ruling of 2026-12-10 ("no decoder on Node", ruled different; J98-2): \`charset=${m}\`: the port reads it through ICU's \`iso-2022-jp\`, which knows JIS X 0208 and nothing ${what}; CPython decodes those runs and the port answers U+FFFD and the escape bytes as text.`;
export const G8_RULED_DIFFERENT = {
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
};

/** The differences nobody has ruled: none since J98-2 (see the header). */
export const UNRULED_MODULES = {};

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
    if (G8_RULED_DIFFERENT[m] !== undefined) {
      cases.push({ name: `ruling: ${name}`, kind: 'json', expected: reference, actual: port, ruling: G8_RULED_DIFFERENT[m] });
      // J98-X: the ruling case proves only that the sides still differ; each side is also held to
      // its literal (the digests J96-1 recorded), so either side moving is red (as G7-2's are).
      observed[m] = { python: digest(reference), node: digest(port) };
      for (const side of ['python', 'node']) {
        cases.push({
          name: `j96 sweep ${m}: the ${side === 'python' ? 'reference' : 'port'} answers as pinned (G8 DC1 / DC2, ruled different)`,
          kind: 'string',
          expected: pins[m]?.[side] ?? '<no pin recorded>',
          actual: observed[m][side],
        });
      }
    } else if (UNRULED_MODULES[m] !== undefined) {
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
  for (const m of [...Object.keys(G8_RULED_DIFFERENT), ...Object.keys(UNRULED_MODULES)]) {
    if (!modules.includes(m)) cases.push({ name: `j96 sweep: ${m} is still a module the port lists`, kind: 'json', expected: true, actual: false });
  }
  if (recording) writeFileSync(PINS, `${JSON.stringify(observed, null, 1)}\n`);
  const unruled = Object.keys(UNRULED_MODULES).length;
  const note =
    `J96-1 sweep: ${modules.length} modules x ${inputs.length} byte strings (+ a CPython-encoded sample where the codec has one), ` +
    `reference CPython ${py.version}; ${Object.keys(G8_RULED_DIFFERENT).length} modules ruled different and pinned per side (G8 DC1 / DC2, J98-2), ` +
    `${unruled} modules UNRULED and pinned per side${recording ? ' (pins RECORDED, nothing compared)' : ''}`;
  return { cases, note };
}

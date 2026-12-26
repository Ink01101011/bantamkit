/**
 * J96-1 (#316 G8 prep): every codec module, through the reader, on both sides.
 *
 * The `charsets` suite pins the single-byte TABLES and ICU's residual on ten CJK codecs. What it
 * did not ask is the question a MIME part asks: handed bytes and a `charset` label, what text
 * does each reader produce? This sweep asks it for EVERY module `CODEC_MODULES` lists (121 on
 * CPython 3.12.13): the reference through `decodeBody` (`ref/charsets_j96_ref.py`),
 * the port through `docread.decodeCharset`, over fifteen fixed byte strings plus, where the
 * codec can encode any of it, a multilingual sample encoded by CPython itself.
 *
 * Every module lands in exactly one of three sets, DECLARED here and never inferred from the run:
 *   - agree: a plain comparison case.
 *   - G8_RULED_DIFFERENT (J98-2): a `ruling:` case, so a run where the two agree is STALE, and
 *     (J98-X) one literal per side in `charsets_j96.pins.json`. Empty since J105-PT51: the six
 *     of G8 DC1 (johab, cp950, four JIS X 0213 byte codecs) have decoders on Node.
 *   - UNRULED: a difference nobody ruled. A `ruling: UNRULED DIVERGENCE (J96-1)` case, and one
 *     literal per side. Empty since J98-2: DC3-DC5 (`unicode_escape`, `raw_unicode_escape`,
 *     `charmap`, `punycode`, ruled "Node (UTF-8)") are agreeing modules.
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

export const G8_RULED_DIFFERENT = {};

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
        const bytes = Buffer.from(hex, 'hex');
        return docread.decodeCharset(bytes, m);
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

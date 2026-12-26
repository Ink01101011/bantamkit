/**
 * crabpot — the work planner three ways: TypeScript, crabpot's generated Python, and `bantamkit.workplan`.
 * (Until J105 this suite was `ts2py`; `run.mjs` still takes that name.)
 *
 * THE PROPERTY (#314). `runtime-ts/src/workplan.ts` compiled by crabpot answers every case
 * in `fixtures/workplan-cases.json` exactly as the TypeScript does, and so does whatever serves
 * `bantamkit.workplan` on the Python side. Each case is compared on three arms against the ONE
 * expected answer written in that file:
 *
 *   node/<case>       `plan` from `runtime-ts/dist/workplan.js` (run `npm run build` if stale)
 *   generated/<case>  the module crabpot writes into this run's scratch, compiled FRESH every run
 *   legacy/<case>     `bantamkit.workplan` from `runtime-py/src` — the committed generated module
 *                     since #314 switched (J85-3); the arm checks what the package actually serves
 *
 * Every arm is compared as TEXT: Node's `JSON.stringify(answer)` against Python's
 * `json.dumps(answer, ensure_ascii=False, separators=(",", ":"))`, so key order (`held` last)
 * is under test and not only the values. A Python arm that raises answers
 * `RAISED <type>: <message>`, one red case naming itself.
 *
 * WHY IT COMPILES AT RUN TIME. A checked-in generated file could go stale against `workplan.ts`
 * and still pass a suite that imported it. Here `tools/crabpot/regen.py` compiles all of
 * `tools/crabpot/modules.json` on every run with the pinned compiler (`CRABPOT_BIN`, or
 * `CRABPOT_CARGO`, or `cargo` on PATH), and `generated/source-sha256` checks the module's header
 * names the bytes on disk. No compiler means this suite is red, with the reason, rather than skipped.
 * `committed/<file>` compares EVERY file under `runtime-py/src/bantamkit/_generated/` but
 * `__init__.py`, sidecars included, byte for byte with that fresh package-mode compile, so a
 * hand-edited body or a compiler change that was never regenerated is red, with the regenerate
 * command (J85-R F4); `committed/coverage` lists the directory, so a file outside the gate is red too.
 * `runtime/toLowerCase …` (J89-7, J89-7b) calls the installed `crabpot_runtime` (the pin's, checked by the ref) on Greek, ǅ,
 * the 55 code points CPython's table lacks and the 307 it classifies apart for final sigma,
 * against Node's `toLowerCase()`, and pins the answers J89-7 used to refuse as literals.
 * `runtime/sort …` (J90-P2) sorts seeded arrays with NaN under four comparators with that runtime's
 * `_js_m_sort` against Node's `.sort`, the order and the comparator's calls.
 * `adapter/…` (J90-P5) lists, with the TypeScript checker, every member the compiled sources read
 * off an object an adapter builds (`lib/adaptermembers.mjs`) and asks the committed adapters what
 * each provides: a member read and not provided is red (it would read `undefined`, silently, as
 * `Stats.ino` did until J90-P4), and so is a read of an adapter type no row claims.
 *
 * WHY THE PYTHON ARMS READ THE FIXTURE THEMSELVES. `ref/crabpot_ref.py` opens the file with
 * `json.load`; the cases are not sent as a payload, because the payload goes through
 * `JSON.stringify`, which would turn `3.0` into `3` and `-0.0` into `0` before Python saw them.
 * Each side parses the same bytes with its own parser, which is what the MCP servers do with a
 * request.
 *
 * THE EXPECTED ANSWERS ARE DATA, WRITTEN ONCE (#312). `fixtures/workplan-cases.json` holds the 21
 * real graphs and the synthetic corpus of `suites/workplan.mjs` (which now reads its inputs from
 * the same file), every `plan()` input in `runtime-ts/test/workplan.test.mjs` and
 * `runtime-py/tests/test_workplan.py`, and adversarial cases where Python and JS semantics split.
 * An input that appears in several places is one case whose `source` lists them all. Every
 * `expected` is the TypeScript planner's answer, written in on 2026-11-15 after every literal those
 * three locations pin (widths, first batches, refusal sentences, `held`) was checked against it.
 *
 * NO RULINGS. Every arm must match the expected answer. Until #314 switched `bantamkit.workplan` to
 * the generated module (J85-3), the hand-written planner differed from the TypeScript on 8 cases,
 * carried here as `ruling:` cases; the switch fixed all 8 on the Python side and the list was
 * deleted (`docs/porting.md`, Generated modules). A disagreement now is a red case, never a ruling.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { adapterReads } from '../lib/adaptermembers.mjs';
import { V8_SORTS_AS_THE_RUNTIME } from '../lib/platform.mjs';
import { compiledSources, generatedFiles, modulesOf, regen } from '../lib/crabpotcompile.mjs';

export const name = 'crabpot';
export const summary = 'workplan three ways: TypeScript, crabpot-generated Python and bantamkit.workplan against one expected file';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(dirname(here));
const FIXTURE = join(here, 'fixtures', 'workplan-cases.json');
const REF = join(here, 'ref', 'crabpot_ref.py');
const SOURCE = 'runtime-ts/src/workplan.ts';

/**
 * The case count per category, typed out. A case dropped from the fixture is red here rather
 * than a smaller suite that still passes.
 */
const HEADLINE = { cases: 148, graph: 21, core: 53, ts: 21, py: 13, adversarial: 40 };

/**
 * THE COMMITTED FILES, byte for byte (J85-R F4). `runtime-py/src/bantamkit/_generated/` is what the
 * wheel serves, and the header line alone cannot vouch for it: a hand-edited body keeps its
 * header, and so does a module that a changed compiler would now write differently. So the suite
 * compiles all of `tools/crabpot/modules.json` afresh in package mode (`lib/crabpotcompile.mjs`)
 * and compares every byte of every file, sidecars included. The committed set is LISTED, not
 * named: a file in the folder without a fresh counterpart (or the reverse) is red.
 */
const REGENERATE = 'regenerate from the repository root: python3 tools/crabpot/regen.py';

function committedCases(ctx, fresh) {
  const { out_dir: committedDir, kept } = modulesOf(repoRoot);
  regen(ctx, fresh);
  const made = generatedFiles(fresh);
  const committedFiles = generatedFiles(join(repoRoot, committedDir), kept);
  const cases = [
    {
      name: 'committed/coverage',
      kind: 'json',
      expected: { committedWithoutAFreshCompile: [], freshButNotCommitted: [] },
      actual: {
        committedWithoutAFreshCompile: committedFiles.filter((f) => !made.includes(f)),
        freshButNotCommitted: made.filter((f) => !committedFiles.includes(f)),
      },
    },
  ];
  for (const file of made) {
    const committed = join(repoRoot, committedDir, file);
    const want = readFileSync(join(fresh, file));
    const have = existsSync(committed) ? readFileSync(committed) : Buffer.alloc(0);
    const same = `${committedDir}/${file} is byte-identical to crabpot's output`;
    cases.push({
      name: `committed/${file}`,
      kind: 'string',
      expected: same,
      actual: want.equals(have)
        ? same
        : `${committedDir}/${file} differs from what crabpot writes now (${have.length} bytes committed, ${want.length} fresh); ${REGENERATE}`,
    });
  }
  return cases;
}

export async function run(ctx) {
  const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  const { plan } = await import(new URL('workplan.js', pathToFileURL(join(ctx.runtimeTs, 'dist', '/'))));

  const bed = join(ctx.scratch, 'crabpot');
  const fresh = join(bed, 'committed');
  mkdirSync(bed, { recursive: true });

  const cases = [...committedCases(ctx, fresh)];
  const generatedPath = join(fresh, 'workplan.py');
  const notes = [];

  // The module is what the source on disk compiles to NOW: its header names those bytes.
  const sha = createHash('sha256').update(readFileSync(join(repoRoot, SOURCE))).digest('hex');
  cases.push({
    name: 'generated/source-sha256',
    kind: 'string',
    expected: `# source-sha256: ${sha}`,
    actual: readFileSync(generatedPath, 'utf8').split('\n')[1] ?? '(no second line)',
  });

  const counts = { cases: fixture.length };
  for (const c of fixture) {
    const category = c.name.split('/')[0];
    counts[category] = (counts[category] ?? 0) + 1;
  }
  cases.push({ name: 'fixture/headline', kind: 'json', expected: HEADLINE, actual: counts });

  const python = ctx.runPython(REF, { fixture: FIXTURE, generated: generatedPath });

  fixture.forEach((c, i) => {
    const expected = JSON.stringify(c.expected);
    let node;
    try {
      node = JSON.stringify(plan(c.input));
    } catch (e) {
      node = `RAISED ${e && e.name}: ${e && e.message}`;
    }
    cases.push({ name: `node/${c.name}`, kind: 'string', expected, actual: node });

    cases.push({ name: `generated/${c.name}`, kind: 'string', expected, actual: python.generated[i] });
    cases.push({ name: `legacy/${c.name}`, kind: 'string', expected, actual: python.legacy[i] });
  });

  notes.push(
    `compiled ${SOURCE} with crabpot this run (sha256 ${sha.slice(0, 12)}); ${fixture.length} cases x 3 arms against fixtures/workplan-cases.json`,
  );

  // J89-7 / J89-7b (J89-R F1, J89-R2 F1): the runtime's `.toLowerCase()`, from the installed
  // `crabpot_runtime`. Each answer is Node's `toLowerCase()` of the same string, on every CPython
  // 3.11-3.14: final sigma in ordinary Greek, ǅ, İ, the 55 code points CPython's table has no
  // mapping for, and (J89-7b) every U+03A3 J89-7 refused: one whose walk reaches a code point the
  // two tables classify apart (a `Cn` one to CPython, U+0295, U+1171E), now answered from Node's
  // class for those 307. `table` puts each of the 307 on both sides of a U+03A3 behind a cased
  // letter, one word apiece, so a wrong class in the runtime's table is a wrong sigma here. The
  // inputs J89-7 pinned as refusals no longer refuse, and nothing does, so each is now pinned
  // against Node's answer typed into this file as well (`LITERAL answers`).
  {
    const lowerNode = (cp) => String.fromCodePoint(cp);
    const fiftyFive = [0x1c89, 0xa7cb, 0xa7cc, 0xa7ce, 0xa7d2, 0xa7d4, 0xa7da, 0xa7dc]
      .concat(Array.from({ length: 22 }, (_, i) => 0x10d50 + i), Array.from({ length: 25 }, (_, i) => 0x16ea0 + i))
      .map(lowerNode);
    const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    const table = [
      0x0295, 0x0897, 0x0ece, ...span(0x1acf, 0x1add), ...span(0x1ae0, 0x1aeb), ...span(0x1c89, 0x1c8a),
      ...span(0xa7cb, 0xa7cf), 0xa7d2, 0xa7d4, ...span(0xa7da, 0xa7dc), 0xa7f1, 0x10d4e, ...span(0x10d50, 0x10d65),
      ...span(0x10d69, 0x10d6d), ...span(0x10d6f, 0x10d85), 0x10ec5, ...span(0x10efa, 0x10eff), 0x11241,
      ...span(0x113bb, 0x113c0), 0x113ce, 0x113d0, 0x113d2, ...span(0x113e1, 0x113e2), 0x1171e, 0x11b60,
      ...span(0x11b62, 0x11b64), 0x11b66, 0x11dd9, ...span(0x11f00, 0x11f01), ...span(0x11f36, 0x11f3a), 0x11f40,
      0x11f42, 0x11f5a, ...span(0x13439, 0x13440), ...span(0x13447, 0x13455), ...span(0x1611e, 0x16129),
      ...span(0x1612d, 0x1612f), ...span(0x16d40, 0x16d42), ...span(0x16d6b, 0x16d6c), ...span(0x16ea0, 0x16eb8),
      ...span(0x16ebb, 0x16ed3), ...span(0x16ff2, 0x16ff3), ...span(0x1df25, 0x1df2a), ...span(0x1e030, 0x1e06d),
      0x1e08f, ...span(0x1e4eb, 0x1e4ef), ...span(0x1e5ee, 0x1e5ef), 0x1e6e3, 0x1e6e6, ...span(0x1e6ee, 0x1e6ef),
      0x1e6f5, 0x1e6ff,
    ].map(lowerNode);
    const agree = [
      'ΣΟΦΟΣ ΛΟΓΟΣ.', 'ΑΣ', 'Σ', 'AΣB', 'Η ΟΔΟΣ ΤΟΥ ΣΟΦΟΥ ΣΑΣ', 'Α­Σ', 'ΑΣ­', 'ΟΔΟΣ ͸',
      '͸ ΣΑ', 'ǅemal ΣΑΣ', 'İstanbul', 'Ᲊ tje', fiftyFive.join(' '), `ΑΣ ${fiftyFive.join('')}`,
      table.map((x) => `A${x}Σ`).join(' '), table.map((x) => `AΣ${x}`).join(' '),
      table.map((x) => `${x}Σ`).join(' '), table.map((x) => `Á${x}́Σ́${x}`).join(' '),
    ];
    // J89-7's six refusals and J89-R2's two, with Node 26.13's answer typed in.
    const answered = [
      ['Α͸Σ', 'α͸σ'], ['ΑΣ͸', 'ας͸'], ['ΑΣ­͸', 'ας­͸'],
      ['ʕΣ', 'ʕσ'], ['ΑΣʕ', 'αςʕ'], ['ΑΣ\u{1171e}', 'ας\u{1171e}'],
      ['ΑΣ\u{1FAE9}', 'ας\u{1FAE9}'], ['\u{16ea0}Σ', '\u{16ebb}ς'],
      ['ΓΕΙΑ ΣΑΣ\u{1FAE9} ΚΑΙ ΕΣΥ.', 'γεια σας\u{1FAE9} και εσυ.'], ['ΟΔΟΣ\u{1FAE8}', 'οδος\u{1FAE8}'],
    ];
    const inputs = [...agree, ...answered.map(([text]) => text)];
    const got = ctx.runPython(REF, { lower: { inputs } }).lower;
    cases.push({ name: 'runtime/toLowerCase: 55 code points in the Node table', kind: 'json', expected: 55, actual: fiftyFive.length });
    cases.push({ name: 'runtime/toLowerCase: 307 code points in the sigma table', kind: 'json', expected: 307, actual: table.length });
    inputs.forEach((text, i) => {
      cases.push({ name: `runtime/toLowerCase agrees with node: ${JSON.stringify(text).slice(0, 60)}`, kind: 'string', expected: text.toLowerCase(), actual: got[i] });
    });
    answered.forEach(([text, lowered], i) => {
      cases.push({ name: `runtime/toLowerCase LITERAL answers: ${JSON.stringify(text)}`, kind: 'string', expected: lowered, actual: got[agree.length + i] });
    });
    notes.push(`runtime toLowerCase: ${inputs.length} inputs against node, ${answered.length} pinned as literals`);
  }

  // J90-P2: the runtime's `.sort(compare)`, from the installed `crabpot_runtime`, against Node's
  // on seeded arrays with NaN (an inconsistent comparator) and lengths past V8's insertion bound and
  // its min run: each order, and the calls the first comparator was made, pair for pair. Until
  // J90-P2 `_js_m_sort` was CPython's `list.sort`: other calls on every CPython, and on 3.13+
  // another order for an inconsistent comparator.
  {
    const SORTS = [
      (a, b) => a - b,
      (a, b) => b - a,
      (a, b) => (a > b ? 1 : 0),
      (a, b) => ((a * 7 + b * 3) % 5) - 2,
    ];
    let seed = 90902;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor(seed / 65536);
    };
    const arrays = [];
    for (let k = 0; k < 120; k += 1) {
      const n = k < 10 ? k : next() % 90;
      arrays.push(Array.from({ length: n }, () => (next() % 7 === 0 ? 'NaN' : next() % 40)));
    }
    const got = ctx.runPython(REF, { sort: { arrays } }).sort;
    arrays.forEach((items, i) => {
      const values = items.map((x) => (x === 'NaN' ? NaN : x));
      const calls = [];
      const logged = (a, b) => {
        calls.push(`${String(a)}<${String(b)}`);
        return a - b;
      };
      const expected = [logged, ...SORTS.slice(1)].map((cmp) => [...values].sort(cmp).map(String).join(','));
      expected.push(calls.join(' '));
      // Another V8 makes other calls, and has another order where NaN makes the comparator
      // inconsistent; what holds on every V8 is the order of a consistent one.
      const held = V8_SORTS_AS_THE_RUNTIME ? expected.length : items.includes('NaN') ? 0 : 2;
      if (held === 0) return;
      cases.push({ name: `runtime/sort agrees with node: ${items.length} items #${i}`, kind: 'json', expected: expected.slice(0, held), actual: got[i].slice(0, held) });
    });
    // Python's own answers, orders and calls, whatever V8 stands beside it.
    cases.push({ name: 'runtime/sort LITERAL answers: the orders and the calls', kind: 'string', expected: '2b4714bed0285555e7e550482666162b71f84f26a9e0ca3d07a2ff5b341d2fc2', actual: createHash('sha256').update(JSON.stringify(got)).digest('hex') });
    notes.push(`runtime sort: ${arrays.length} arrays x ${SORTS.length} comparators against node, ${V8_SORTS_AS_THE_RUNTIME ? 'with the calls' : 'the consistent orders without NaN only: this V8 sorts with other calls'}`);
  }

  // J90-P5: every member the compiled modules read off an adapter's object is one it provides.
  {
    const audit = adapterReads(repoRoot, compiledSources(ctx));
    const classes = Object.keys(audit.classes).sort();
    const got = ctx.runPython(REF, { adapters: { classes, scratch: join(bed, 'adapters') } }).adapters;
    cases.push({ name: 'adapter/every read of an adapter type has a row', kind: 'json', expected: [], actual: audit.unclassified });
    for (const cls of classes) {
      const read = audit.classes[cls];
      cases.push({
        name: `adapter/${cls} provides every member compiled code reads (${read.join(', ')})`,
        kind: 'json',
        expected: [],
        actual: read.filter((m) => !got.classes[cls].includes(m)),
      });
    }
    for (const [provider, rows] of Object.entries(audit.dicts).sort()) {
      const samples = got.dicts[provider] ?? [];
      for (const row of rows) {
        const shaped = samples.filter((d) => Object.entries(row.literals).every(([k, v]) => d[k] === v));
        const best = shaped.length === 0 ? row.members : shaped
          .map((d) => row.members.filter((m) => !Object.hasOwn(d, m)))
          .reduce((a, b) => (b.length < a.length ? b : a));
        cases.push({
          name: `adapter/${provider} ${JSON.stringify(row.literals)} provides ${row.members.join(', ')}`,
          kind: 'json',
          expected: [],
          actual: best,
        });
      }
    }
    notes.push(`adapter members: ${audit.count} reads of members declared outside the compiled sources, ${classes.length} adapter classes and ${Object.keys(audit.dicts).length} dict producers checked`);
  }
  return { cases, notes };
}

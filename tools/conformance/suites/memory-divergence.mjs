/**
 * memory-divergence (#316, J103-K1): the store divergence instrument, ported from the Python-only
 * agent library to `runtime-ts/src/memory/divergence.ts` and compiled back to
 * `bantamkit/_generated/divergence.py` (the owner's 2026-12-11 order). Both runtimes answer every
 * call over the same beds (`lib/divergence_beds.mjs`): `parse_fact` over every shape and refusal,
 * `read_store` over the index, duplicate, archive, case and listing beds, `compare_stores` in all
 * five categories with `explain()`'s bytes, `store_availability` in its three states, the two
 * roots under pins, linked worktrees and overrides, and seeded store pairs. No case is ruled: the
 * one difference the port keeps is the TYPE of a root (`pathlib.Path` on Python, a string on Node;
 * owner ruling Q3b), and the calls compare its string.
 *
 * A side-to-side comparison stays green when a regression lands on both sides, so a few answers
 * are also pinned to literals per side (`LITERAL:`).
 */
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildBeds, nodeAnswers } from '../lib/divergence_beds.mjs';

export const name = 'memory-divergence';
export const summary = 'memory-divergence: parse_fact, read_store, compare_stores, explain and the two roots, one source (J103-K1)';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const REF = join(here, 'ref', 'divergence_ref.py');

/** The nine names `bantamkit.memory` re-exports from `divergence`, and npm's spelling of each. */
const NPM_NINE = [
  'BodyDiff',
  'DivergenceReport',
  'StoredFact',
  'UnparseableFact',
  'bantamkitStoreRoot',
  'compareStores',
  'nativeStoreRoot',
  'parseFact',
  'readStore',
];

export async function run(ctx) {
  const cases = [];
  const notes = [];
  const root = join(ctx.scratch, 'memory-divergence');
  const { calls, cleanup } = buildBeds(root, { seeded: 40 });
  try {
    const py = ctx.runPython(REF, { calls }).results;
    const node = await nodeAnswers(ctx.runtimeTs, calls);
    calls.forEach((c, i) => cases.push({ name: `J103-K1 ${c.label}`, kind: 'json', expected: py[i], actual: node[i] }));

    const at = (label) => calls.findIndex((c) => c.label === label);
    const pin = (label, want, pick = (x) => x) => {
      const i = at(label);
      if (i < 0) throw new Error(`memory-divergence: no call labelled ${label}`);
      cases.push({ name: `LITERAL: J103-K1 python: ${label}`, kind: 'json', expected: want, actual: pick(py[i]) });
      cases.push({ name: `LITERAL: J103-K1 node: ${label}`, kind: 'json', expected: want, actual: pick(node[i]) });
    };
    const tail = (x) => (typeof x?.message === 'string' ? { error: x.error, message: x.message.replace(/^.*?\.md: /, '<file>: ') } : x);
    pin('parse_fact neither', {
      error: 'MemoryValidationError',
      message: "<file>: no 'type' at the top level and none under 'metadata:' — this file matches neither store's shape",
    }, tail);
    pin('parse_fact empty-frontmatter', { error: 'MemoryValidationError', message: '<file>: frontmatter is not a mapping' }, tail);
    pin('parse_fact int-name', { error: 'MemoryValidationError', message: "<file>: no usable 'name'" }, tail);
    pin('parse_fact anchor', {
      error: 'MemoryValidationError',
      message: '<file>: "&" starts an anchor \u2014 YAML this codec does not implement, so it is refused rather than read as plain text: "&x d"',
    }, tail);
    pin('parse_fact bad-date', { error: 'YamlConstructError', message: 'day is out of range for month' });
    pin('parse_fact surrogate-description', 'lone � and �', (x) => x.description);
    pin('parse_fact both', ['bantamkit', 'user'], (x) => [x.shape, x.type]);
    pin('parse_fact nested-native', ['native', 'user'], (x) => [x.shape, x.type]);
    pin('native_store_root from a non-ASCII checkout', true, (x) => x.path.endsWith('-rt-r-p---o-x/memory'));
    pin('compare_stores every category', [['only-a'], ['only-b'], ['body', 'both'], ['both', 'desc'], 1, 1, false], (r) => [
      r.only_in_a,
      r.only_in_b,
      r.body_differs.map((d) => d.name),
      r.description_differs.map((d) => d.name),
      r.unparseable.filter((u) => u.path.endsWith('/a/facts/broken.md')).length,
      r.unparseable.filter((u) => u.path.endsWith('/b/broken.md')).length,
      r.clean,
    ]);
    pin('compare_stores every category', [9, 12], (r) => r.body_differs.filter((d) => d.name === 'body').map((d) => [d.a_bytes, d.b_bytes])[0]);
    pin(
      'explain a clean report',
      'A /a (0 facts) vs B /b (0 facts): only_in_a=0 only_in_b=0 body_differs=0 description_differs=0 unparseable=0 clean=True\n  A = /a\n  B = /b\n  no divergence.',
      (x) => x.explain,
    );
    pin(
      'explain the repr of hostile descriptions',
      [
        "      A: 'plain'",
        '      A: "it\'s"',
        "      A: 'say \"hi\"'",
        "      A: 'both \\' and \"'",
        "      A: 'back\\\\slash'",
        "      A: 'tab\\tnl\\ncr\\r'",
        "      A: '\\x00\\x01\\x1b\\x7f'",
        "      A: '\\x80\\x85\\x9f\\xa0\\xad'",
        "      A: '\\u2028\\u2029\\u200b\\ufeff\\u3000'",
        "      A: '\\ud800 lone \\udfff'",
        "      A: '\\ue000\\U000f0000'",
        "      A: '\\u0378 unassigned'",
      ],
      (x) =>
        x.explain
          .split('\n')
          .filter((l) => l.startsWith("      A: '") || l.startsWith('      A: "'))
          .filter((l) => !/[^\x00-\x7f]/.test(l))
          .slice(0, 12),
    );

    // The npm surface (R2, case by case): the nine names `bantamkit.memory` re-exports, from the
    // package's own entry point, runtime classes where Python's are constructible dataclasses.
    const index = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'index.js')).href);
    cases.push({
      name: 'J103-K1 npm: the nine divergence names bantamkit.memory re-exports, from index.js',
      kind: 'json',
      expected: NPM_NINE.map((n) => [n, 'function']),
      actual: NPM_NINE.map((n) => [n, typeof index[n]]),
    });
    notes.push(`${calls.length} calls over the beds (40 seeded store pairs), each answered by both runtimes`);
  } finally {
    cleanup();
  }
  return { cases, notes };
}

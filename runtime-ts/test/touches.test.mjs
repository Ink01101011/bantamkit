/**
 * #257 — `touches`: one batch never holds two units that write the same file. Pinned as literals,
 * the same cases as `runtime-py/tests/test_touches.py`, because a rule that regressed on both
 * runtimes at once would still compare equal in the differential
 * (`differential-is-blind-to-symmetric-regression`).
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { plan } from '../dist/workplan.js';

// ------------------------------------------------------------- Layer 1: hold rule (D2, D3)

test('no touches anywhere answers exactly as before', () => {
  assert.deepEqual(plan([{ id: 'a' }, { id: 'b' }, { id: 'c', depends_on: ['a'] }]), {
    batches: [['a', 'b'], ['c']],
    sequence: ['a', 'b', 'c'],
    width: 2,
  });
});

test('two units sharing a path are split and a disjoint one stays', () => {
  const nodes = [
    { id: 'a', touches: ['src/x.py'] },
    { id: 'b', touches: ['src/x.py'] },
    { id: 'c', touches: ['src/y.py'] },
  ];
  assert.deepEqual(plan(nodes), {
    batches: [['a', 'c'], ['b']],
    sequence: ['a', 'c', 'b'],
    width: 2,
    held: [{ id: 'b', batch: 0, by: 'a', path: 'src/x.py' }],
  });
});

test('priority decides which contender keeps the batch', () => {
  const answer = plan([{ id: 'a', touches: ['f'] }, { id: 'b', touches: ['f'], priority: 5 }]);
  assert.deepEqual(answer.batches, [['b'], ['a']]);
  assert.deepEqual(answer.held, [{ id: 'a', batch: 0, by: 'b', path: 'f' }]);
});

test("a held unit's dependents still wait for it", () => {
  const nodes = [{ id: 'a', touches: ['f'] }, { id: 'b', touches: ['f'] }, { id: 'c', depends_on: ['b'] }];
  assert.deepEqual(plan(nodes).batches, [['a'], ['b'], ['c']]);
});

test("the path named is the first shared one in the held unit's order", () => {
  const nodes = [{ id: 'a', touches: ['p', 'q'] }, { id: 'b', touches: ['r'] }, { id: 'c', touches: ['r', 'q'] }];
  assert.deepEqual(plan(nodes).held, [{ id: 'c', batch: 0, by: 'b', path: 'r' }]);
});

test('an empty declaration carries an empty held; null is no declaration', () => {
  assert.deepEqual(plan([{ id: 'a', touches: [] }]).held, []);
  assert.equal('held' in plan([{ id: 'a', touches: null }]), false);
});

// ---------------------------------------------------------------- Layer 1: refusals (D5)

const BAD = [
  ['src/x.py', '"src/x.py"'],
  [[''], '""'],
  [['/etc/passwd'], '"/etc/passwd"'],
  [['C:/x'], '"C:/x"'],
  [['a\\b'], '"a\\\\b"'],
  [['a/../b'], '"a/../b"'],
  [['./a'], '"./a"'],
  [['a//b'], '"a//b"'],
  [['ok', 3], '3'],
  [['ไฟล์/../x'], '"ไฟล์/../x"'],
];
for (const [touches, shown] of BAD) {
  test(`touches ${JSON.stringify(touches)} is refused by id`, () => {
    assert.deepEqual(plan([{ id: 'n1', touches }]), {
      result: 'error',
      reason: `node n1 touches ${shown}, which is not a plain relative path`,
    });
  });
}

test('shape is checked before duplicates', () => {
  assert.equal(
    plan([{ id: 'a' }, { id: 'a', touches: ['/x'] }]).reason,
    'node a touches "/x", which is not a plain relative path',
  );
});

/**
 * `buildWeak` looks a touch's uses up as a range of the session's uses ordered by `seq`. Here it
 * runs beside the pairing loop of release 1.0.0 (every touch against every use), and the two maps
 * are compared entry by entry, insertion order included. The same cases as
 * runtime-py/tests/test_touch_graph_range.py.
 */
import './_sandbox.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cmpCodepoint } from '../dist/pysem.js';
import { WEAK_SPAN, WEAK_TS_MAX, buildWeak } from '../dist/touch/graph.js';
import { TouchLog } from '../dist/touch/log.js';

const integral = (v) => typeof v === 'number' && Number.isInteger(v);

/** The pairing of 1.0.0. */
function everyPair(rows) {
  const sessions = new Map();
  for (const r of rows) {
    if (typeof r.session !== 'string' || !integral(r.seq) || typeof r.ts !== 'string') continue;
    if (!sessions.has(r.session)) sessions.set(r.session, [[], []]);
    const [touches, uses] = sessions.get(r.session);
    if (r.op === 'use' && typeof r.fact === 'string') uses.push(r);
    else if (['read', 'edit', 'write'].includes(r.op) && typeof r.path === 'string') touches.push(r);
  }
  const out = new Map();
  for (const [touches, uses] of sessions.values()) {
    for (const t of touches) {
      const turn = t.via === 'bash-turn' && integral(t.from);
      for (const u of uses) {
        if (!(turn ? t.from < u.seq && u.seq <= t.seq : Math.abs(u.seq - t.seq) <= WEAK_SPAN)) continue;
        if (!out.has(t.path)) out.set(t.path, new Map());
        if (!out.get(t.path).has(u.fact)) out.get(t.path).set(u.fact, []);
        out.get(t.path).get(u.fact).push(u.ts);
      }
    }
  }
  for (const facts of out.values()) {
    for (const [f, list] of facts) facts.set(f, [...new Set(list)].sort(cmpCodepoint).slice(-WEAK_TS_MAX));
  }
  return out;
}

const entries = (m) => [...m].map(([p, facts]) => [p, [...facts]]);
const same = (rows) => {
  const want = entries(everyPair(rows));
  assert.deepEqual(entries(buildWeak(rows)), want);
  return want;
};

const ts = (n) => `2026-10-16T00:${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}Z`;
const t = (seq, p, extra = {}) => ({ ts: ts(0), session: 's', seq, op: 'edit', path: p, ...extra });
const turn = (seq, from, p) => t(seq, p, { op: 'write', via: 'bash-turn', from });
const u = (seq, fact, extra = {}) => ({ ts: ts(Math.abs(seq % 3600)), session: 's', seq, op: 'use', fact, ...extra });

const CASES = {
  'both ends of the span': [t(50, 'p'), u(29, 'out'), u(30, 'low'), u(70, 'high'), u(71, 'out')],
  'no seq': [t(1, 'p'), u(2, 'f'), { ts: ts(1), session: 's', op: 'use', fact: 'g' }, { ts: ts(1), session: 's', op: 'edit', path: 'q' }, t('3', 'r'), u(null, 'h')],
  'equal seq': [u(5, 'b'), t(5, 'p'), u(5, 'a'), t(5, 'q'), u(5, 'b', { ts: ts(9) })],
  'uses out of seq order keep the order of the rows': [t(10, 'p'), u(30, 'late'), u(1, 'early'), u(11, 'mid'), u(2, 'late'), t(2, 'q')],
  'negative': [t(-30, 'p'), u(-50, 'low'), u(-51, 'out'), u(-10, 'high'), u(-9, 'out'), turn(-10, -51, 'w')],
  'at 2^53': [t(2 ** 53, 'p'), u(2 ** 53 - 20, 'a'), u(2 ** 53 + 20, 'b'), u(2 ** 53 + 22, 'c'), u(2 ** 53 - 22, 'd'), turn(2 ** 53 + 2, 2 ** 53, 'w')],
  'the last safe integer': [t(2 ** 53 - 1, 'p'), u(2 ** 53 - 1, 'a'), u(2 ** 53 - 21, 'b'), u(2 ** 53 - 22, 'c'), t(-(2 ** 53 - 1), 'q'), u(-(2 ** 53 - 1), 'd')],
  'an unsafe from only': [turn(9, -(2 ** 60), 'w'), u(-500, 'a'), u(9, 'b')],
  'from after the touch': [turn(9, 30, 'w'), u(9, 'a'), u(20, 'b'), turn(9, 9, 'x')],
  'from that is no integer falls back to the span': [turn(9, 1.5, 'w'), turn(9, '3', 'x'), u(1, 'a'), u(29, 'b'), u(30, 'c')],
  'more stamps than are kept': [t(50, 'p'), ...Array.from({ length: 45 }, (_, i) => u(70 - i, 'f', { ts: ts((i * 17) % 101) }))],
  'two sessions': [t(5, 'p'), u(6, 'f', { session: 'z' }), t(6, 'q', { session: 'z' }), u(7, 'g'), t(2 ** 60, 'r', { session: 'big' }), u(2 ** 60, 'h', { session: 'big' })],
  'missing ts': [t(1, 'p'), { session: 's', seq: 2, op: 'use', fact: 'f' }, u(2, 'g', { ts: null }), t(2, 'q', { ts: 5 }), u(3, 'h')],
  'Thai paths and facts': [u(3, 'ข้อเท็จจริง'), t(1, 'เอกสาร/บันทึก.md'), u(2, '__proto__'), t(2, '__proto__')],
  'no uses': [t(1, 'p'), turn(2, 1, 'q')],
};

/**
 * `rows` with 40 more uses in each of its sessions, far from every touch: enough for the session to
 * be looked up by range. Half of them stand before the rows, so its uses are also out of order.
 */
function padded(rows) {
  const sessions = [...new Set(rows.map((r) => r.session))];
  const far = sessions.flatMap((session) => Array.from({ length: 40 }, (_, i) => u(1_000_000 + i, 'far', { session })));
  return [...far.slice(0, far.length / 2), ...rows, ...far.slice(far.length / 2)];
}

for (const [name, rows] of Object.entries(CASES)) {
  test(`as every pair: ${name}`, () => {
    assert.deepEqual(same(padded(rows)), same(rows));
  });
}

test('the cases that must pair do', () => {
  assert.deepEqual(same(CASES['both ends of the span']).map(([p, f]) => [p, f.map(([n]) => n)]), [['p', ['low', 'high']]]);
  assert.deepEqual(same(CASES['uses out of seq order keep the order of the rows'])[0][1].map(([n]) => n), ['late', 'early', 'mid']);
  assert.equal(same(CASES['more stamps than are kept'])[0][1][0][1].length, WEAK_TS_MAX);
});

function random(seed) {
  let a = seed;
  return (k) => {
    a = (a * 48271) % 2147483647;
    return a % k;
  };
}

test('as every pair: random logs', () => {
  const names = ['a', 'é', 'ก', '__proto__', '\u{1f600}', '\uffff', ''];
  let paired = 0;
  for (let n = 1; n <= 300; n++) {
    const r = random(n * 7919);
    const top = [30, 200, 2000][r(3)];
    const ordered = n % 2 === 0; // half of the logs count up, as a written log mostly does
    let at = 0;
    const seq = () => {
      const q = r(100);
      if (q < 3) return [null, '7', 1.5, true, undefined][r(5)];
      if (q < 5) return -r(50);
      if (n % 10 === 0 && q < 30) return 2 ** 53 - 20 + r(60);
      return ordered ? (at += r(3)) : r(top);
    };
    const rows = Array.from({ length: 20 + r(300) }, () => {
      const s = seq();
      const row = { session: `s${r(1 + (n % 5))}`, seq: s, ts: r(50) === 0 ? null : ts(r(90)) };
      if (r(3) === 0) return { ...row, op: 'use', fact: `${names[r(7)]}${r(6)}` };
      const touch = { ...row, op: ['read', 'edit', 'write', 'other'][r(4)], path: `${names[r(7)]}/${r(12)}` };
      return r(5) < 2 ? { ...touch, via: 'bash-turn', from: typeof s === 'number' ? s - r(120) + 10 : seq() } : touch;
    });
    paired += same(rows).length;
  }
  assert.ok(paired > 1000);
});

test('a log cut in the middle of a line', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-weak-cut-'));
  const log = new TouchLog(home, 'repo');
  log.appendTouch('s', 1, 'edit', 'src/a.py', null, null, ts(1));
  log.appendUse('s', 2, 'kept', 'recall_hit', ts(2));
  log.appendUse('s', 3, 'cut', 'recall_hit', ts(3));
  fs.truncateSync(log.path, fs.statSync(log.path).size - 12);
  assert.deepEqual(same(log.read()), [['src/a.py', [['kept', [ts(2)]]]]]);
});

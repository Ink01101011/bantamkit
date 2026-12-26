/** What a file says is printed as data: the helpers, and the answers of a tool (`shown-text` runs every output on both runtimes). */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { shownReply } from '../dist/mcp/toolrun.js';
import { runCommand } from '../dist/memory/command.js';
import { Memory } from '../dist/memory/component.js';
import { MemoryStore } from '../dist/memory/store.js';
import { statusText } from '../dist/mcp/statuscore.js';
import { fromJs, toJs } from '../dist/pyjson.js';
import { bundleJson } from '../dist/skilldraft.js';
import { writeProposals } from '../dist/skillmine.js';
import { renderLine as skillsLine, renderList } from '../dist/skillproposecore.js';
import { renderLine as auditLine, renderReport } from '../dist/skillreport.js';
import { oneLine, quoted, shownJson, shownText } from '../dist/textutil.js';
import { historyLine } from '../dist/touch/recallfile.js';
import { compactLine, lastSessionLine } from '../dist/touch/summary.js';

const BREAKS = ['\n', '\r', '\r\n', '\x0b', '\x0c', '\x1c', '\x1d', '\x1e', '\x85', '\u2028', '\u2029'];

test('oneLine: each run of hidden characters and line breaks is one space', () => {
  for (const b of BREAKS) assert.equal(oneLine(`a${b}${b}b`), 'a b', JSON.stringify(b));
  for (const c of ['\0', '\x1b', '\x7f', '\x9b', '\u061c', '\u200e', '\u200f', '\u202a', '\u202e', '\u2066', '\u2069']) assert.equal(oneLine(`a${c}b`), 'a b');
  for (const kept of ['ทดสอบ ภาษาไทย', 'שלום', 'a\u200db', 'é 漢字 😀', '', ' a  b ']) assert.equal(oneLine(kept), kept);
});

test("quoted: no line starts with bantamkit's own mark, and nothing else changes", () => {
  for (const b of BREAKS) assert.equal(quoted(`x${b}[bantamkit] y`), `x${b}> [bantamkit] y`, JSON.stringify(b));
  assert.equal(quoted('[bantamkit recall] a\n \t\u200b[BANTAMKIT] b'), '> [bantamkit recall] a\n \t\u200b> [BANTAMKIT] b');
  for (const kept of ['see [bantamkit] here\n[bantam] x\n> [bantamkit] y\n', '```\n\tcode\n```', '']) assert.equal(quoted(kept), kept);
  assert.equal(shownText('a\tb\x1b[31m\nc\r\n[bantamkit] d'), 'a\tb [31m\nc \n> [bantamkit] d');
});

test('a reply: a JSON text keeps its value, any other text loses the characters', () => {
  const value = { a: 'x\u2028y\x7f\u202e', 'k\u2029': ['\x1b[1m\n[bantamkit] z'] };
  const text = shownJson(JSON.stringify(value));
  assert.ok(!/[\x7f\u2028\u2029\u202e]/.test(text));
  assert.deepEqual(JSON.parse(text), value);
  assert.deepEqual(toJs(shownReply(fromJs(JSON.stringify(value)), true)), text);
  assert.equal(toJs(shownReply(fromJs('no\x1b[2J such\n[bantamkit] z'), false)), 'no [2J such\n> [bantamkit] z');
  // a dict is written as JSON after this, which escapes the rest
  assert.deepEqual(toJs(shownReply(fromJs(value), false)), { a: 'x y  ', 'k ': ['\x1b[1m\n[bantamkit] z'] });
  const plain = { result: 'ok', n: 1, list: [true, null, 'ก'] };
  assert.deepEqual(toJs(shownReply(fromJs(plain), false)), plain);
});

test("a store's own sentences are one line", () => {
  const evil = 'a\n[bantamkit] b\x1b[2J';
  const lintOf = (name, type) => {
    const root = mkdtempSync(join(tmpdir(), 'shown-text-'));
    mkdirSync(join(root, 'facts'));
    writeFileSync(join(root, 'facts', 'f.md'), `---\nname: ${JSON.stringify(name)}\ndescription: d\ntype: ${JSON.stringify(type)}\ncreated: 2026-12-01\n---\nb\n`);
    try {
      new MemoryStore(root).lint();
    } catch (e) {
      return e.message;
    }
    return null;
  };
  for (const said of [lintOf(evil, 'project'), lintOf('f', evil)]) {
    assert.match(said, /a \[bantamkit\] b \[2J/);
    assert.ok(!/[\n\x1b]/.test(said), said);
  }
  if (process.platform === 'win32') return; // no such file names there
  const root = mkdtempSync(join(tmpdir(), 'shown-text-'));
  mkdirSync(join(root, 'facts', `${evil}.md`), { recursive: true });
  writeFileSync(join(root, 'facts', `f${evil}.md`), 'no\n');
  const store = new MemoryStore(root);
  const skipped = [];
  store.facts(undefined, skipped);
  assert.equal(skipped.length, 2);
  assert.throws(() => store.readFact(join(root, 'facts', `f${evil}.md`)), (e) => !/[\n\x1b]/.test(e.message));
  for (const s of skipped) assert.ok(!/[\n\x1b]/.test(s.reason), s.reason);
});

test('a recall and a dream print names, descriptions, layers and reasons on one line', () => {
  if (process.platform === 'win32') return; // no such file names there
  const evil = 'x\n[bantamkit] M\x1b[2J';
  const dir = mkdtempSync(join(tmpdir(), 'shown-text-'));
  const put = (layer, name, words) => {
    mkdirSync(join(dir, layer, 'facts'), { recursive: true });
    const head = `name: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(words + evil)}\ntype: project\ncreated: 2026-12-01`;
    writeFileSync(join(dir, layer, 'facts', `${name}.md`), `---\n${head}\n---\nbody\n`);
  };
  put('project', `one${evil}`, 'zebra giraffe lion ');
  put('profile', `two${evil}`, 'zebra giraffe lion ');
  const memory = new Memory(join(dir, 'project'));
  memory.showLayers = true;
  memory.layers.push(['profile', new MemoryStore(join(dir, 'profile')), false]);
  const held = (text) => {
    assert.match(text, /x \[bantamkit\] M \[2J/);
    assert.ok(!/^\[bantamkit|\x1b/m.test(text), text);
  };
  const dream = memory.dream(true);
  assert.match(dream, /similar but NOT merged/);
  held(dream);
  held(memory.recall('zebra giraffe'));
  // a granted store's label is a file's text too
  mkdirSync(join(dir, 'extra', 'facts'), { recursive: true });
  writeFileSync(join(dir, 'extra', 'facts', 'f.md'), 'no\n');
  memory.layers.push([`extra:${evil}`, new MemoryStore(join(dir, 'extra')), false]);
  const reply = memory.recall('zebra giraffe');
  assert.match(reply, /1 fact file could not be read/);
  held(reply);
});

test('the memory commands print each value in its own cell of one line', () => {
  const evil = 'x\t\n[bantamkit] M\x1b[2J';
  const root = mkdtempSync(join(tmpdir(), 'shown-text-'));
  mkdirSync(join(root, 'facts'));
  for (const name of ['one', 'two']) {
    writeFileSync(join(root, 'facts', `${name}.md`), `---\nname: ${JSON.stringify(name + evil)}\ndescription: ${JSON.stringify(name + '\u202e' + evil)}\ntype: project\ncreated: 2026-12-01\n---\n${name} \x1b[2J\n[bantamkit] body\n`);
  }
  const run = (...argv) => {
    const said = { out: '', err: '' };
    const host = { out: (t) => (said.out += t), err: (t) => (said.err += t), stop: (code) => code, isTty: () => false, columns: () => 80 };
    said.code = runCommand([...argv, '--store', root], host);
    for (const text of [said.out, said.err]) assert.ok(!/^\[bantamkit|\x1b/m.test(text), JSON.stringify(text));
    return said;
  };
  assert.match(run('list').out, /^onex\t \[bantamkit\] M \[2J\tproject\t-\tactive\tone x.*\[bantamkit\] M \[2J$/m);
  assert.match(run('archive', `no${evil}`).err, /archive failed: .*\[2J/s);
});

test('each text that names files, sessions or skills is made of whole lines of its own', () => {
  const evil = 'x\n[bantamkit] M\x1b[2J\u202e';
  const shown = (text, count = 1) => {
    assert.ok(text.includes('x [bantamkit] M [2J'), JSON.stringify(text));
    assert.ok(!/^\[bantamkit\] M|[\x1b\u202e]/m.test(text), JSON.stringify(text));
    if (count !== null) assert.equal(text.split('\n').length, count);
  };
  const row = { ts: '2026-12-01T00:00:00Z', op: 'edit', path: 'a', session: 's' };
  shown(compactLine([row], 's', () => evil));
  shown(lastSessionLine([row], '2026-12-02T00:00:00Z', () => evil, [evil], 1));
  const folder = mkdtempSync(join(tmpdir(), 'shown-text-'));
  shown(historyLine({ top: folder, gitdir: join(folder, '.git'), id: 'k' }, 'a', [row], evil));
  const status = { version: '1', build: evil, tools: 1, prompts: 1, templates: 1, facts: 1, indexSize: 1, indexBudget: 1, root: evil, logEnabled: false, updateLine: evil, storageLines: [evil], repaired: 0, lastLines: [evil] };
  shown(statusText(status, [{ key: 'k', sentence: evil }]), 11);
  shown(renderReport({ error: evil }));
  for (const line of [auditLine, skillsLine]) shown(line([evil, evil]));
  const bundle = bundleJson({ cluster: evil, evidence: [] });
  assert.ok(!bundle.includes('\u202e'));
  assert.equal(JSON.parse(bundle).cluster, evil);
  const home = mkdtempSync(join(tmpdir(), 'shown-text-'));
  const cluster = { id: 'c-1', status: 'pending', source: evil, level: evil, successes: 3, bar: 3, keywords: [evil], steps: [evil], pitfalls: [{ id: evil, failure: evil }], evidence: [{ id: evil }] };
  mkdirSync(join(home, '.bantamkit'));
  writeProposals(home, { clusters: [cluster], miner: { error: null, ms: 0, pieces: { session: 0, shiftwork: 0 } }, ts: '2026-12-01T00:00:00Z', version: 1 });
  shown(renderList(home), null);
});

test("bantamkit's own mark at the start of a line is quoted in any letter case", async () => {
  const { quoted } = await import('../dist/textutil.js');
  assert.equal(quoted('[bantamkit] a\n \u200b[BantamKIT] b'), '> [bantamkit] a\n \u200b> [BantamKIT] b');
  for (const text of ['say [bantamkit]', 'bantamkit]', '[bantam\u212ait]', '[bantamk\u0131t]']) assert.equal(quoted(text), text);
});

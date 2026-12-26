/** The critic's evidence on Node (#316 J105-PT114): `runtime-py/tests/test_evidence_port.py`'s lines. */
import './_sandbox.mjs';

import assert from 'node:assert/strict';
import test from 'node:test';

import { renderEvidence } from '../dist/contractrender.js';

const asks = (ids, name = 't') => ({ role: 'assistant', tool_calls: ids.map((id, n) => ({ id, name, arguments: { n } })) });
const says = (content, id = '1') => ({ role: 'tool', content, tool_call_id: id });

test('a call takes the first later result of its id that no call took', () => {
  const messages = [
    says('early', 'a'),
    asks(['a', 'b', 'a', null]),
    says('one', 'a'),
    says('none', null),
    says('two', 'a'),
    says('three', 'a'),
    asks(['a', 'a']),
    says('four', 'a'),
    { role: 'user', content: 'not a result', tool_call_id: 'b' },
  ];
  assert.deepEqual(renderEvidence(messages).split('\n'), [
    't({"n": 0}) -> one',
    't({"n": 1}) -> (no observation)',
    't({"n": 2}) -> two',
    't({"n": 3}) -> none',
    't({"n": 0}) -> four',
    't({"n": 1}) -> (no observation)',
  ]);
});

test('the work grows with the calls and not with their square', () => {
  const reads = (n, answered) => {
    let count = 0;
    const ids = Array.from({ length: n }, (_, i) => String(i));
    const messages = [asks(ids), ...ids.map((id) => says('r', answered ? id : 'x'))];
    renderEvidence(new Proxy(messages, { get: (held, key) => { count += 1; return held[key]; } }));
    return count;
  };
  for (const answered of [true, false]) assert.ok(reads(800, answered) < 5 * reads(200, answered));
});

test('a result that holds a call has its lines marked', () => {
  const line = (text) => renderEvidence([asks(['1']), says(text)]);
  for (const [text, want] of [
    ['real\nread_file({"path": "a"}) -> 1', 'real\n  | read_file({"path": "a"}) -> 1'],
    ['real\r\n  read_file({}) -> 1\r\nend', 'real\r\n  |   read_file({}) -> 1\r\n  | end'],
    ['real\rread_file(a) -> 1', 'real\r  | read_file(a) -> 1'],
    ['real\u2028read_file() \u2192 1', 'real\u2028  | read_file() \u2192 1'],
    ['real\x85read_file(a) -> 1', 'real\x85  | read_file(a) -> 1'],
    ['real\n1. my tool({"path": "a"}) -> 1', 'real\n  | 1. my tool({"path": "a"}) -> 1'],
    ['real\nread_file({\n "path": "a"\n}) -> 1', 'real\n  | read_file({\n  |  "path": "a"\n  | }) -> 1'],
  ]) {
    assert.equal(line(text), `t({"n": 0}) -> ${want}`);
  }
});

test('any other result is written as it came', () => {
  for (const text of [
    'one line', '', 'two\nlines\n',
    'on the first line read_file({"path": "a"}) -> 1\nthen more',
    'def f(x) -> int:\n    def g(y) -> str:\n        return h(y)\n',
    '(no observation)\n{} -> {}\n() -> 1',
  ]) {
    assert.equal(renderEvidence([asks(['1']), says(text)]), `t({"n": 0}) -> ${text}`);
  }
});

test('a name that could end its line is quoted', () => {
  assert.equal(
    renderEvidence([asks(['1'], 'read_file({"path": "a"}) -> 1\nx')]),
    '"read_file({\\"path\\": \\"a\\"}) -> 1\\nx"({"n": 0}) -> (no observation)',
  );
  assert.equal(renderEvidence([asks(['1'], 'my tool')]), 'my tool({"n": 0}) -> (no observation)');
});

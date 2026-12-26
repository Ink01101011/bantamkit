/** `mcp/frames.ts` alone; the same literals as `test_mcpstdio_frames.py`, which asks the SDK too. */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decideFrame } from '../dist/mcp/frames.js';

const act = (code) => decideFrame(`{"jsonrpc":"2.0","id":1,"error":{"code":${code},"message":"why"}}`, () => false).act;

test('an error whose code is an int to the reference SDK is passed on, any other is answered', () => {
  const read = [
    '\u00a01', '\f1\v', '\x851\u3000', '1'.repeat(330), `-${'1'.repeat(4300)}`,
    '0__1', '0-1', '+0_-1', '-09', '1_0.00', '0'.repeat(5000),
  ];
  const refused = [
    '\ufeff1', '\x1c1', '1'.repeat(4301), `-1${'0'.repeat(4300)}`,
    '+-1', '0-01', '0_', '1__0', '1.', '\u0663', '1e2', '',
  ];
  for (const text of read) assert.equal(act(JSON.stringify(text)), 'pass', JSON.stringify(text).slice(0, 40));
  for (const text of refused) assert.equal(act(JSON.stringify(text)), 'answer', JSON.stringify(text).slice(0, 40));
  assert.equal(act('1'.repeat(330)), 'pass');
  assert.equal(act('1e400'), 'answer');
});

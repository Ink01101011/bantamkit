/** What the status looks at on disk (`mcp/statusread.ts`). Mirrors `runtime-py/tests/test_status_surface.py`. */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { indexSize } from '../dist/mcp/statusread.js';

test('an index that is absent is empty, and one that cannot be read is unknown', () => {
  const root = mkdtempSync(join(tmpdir(), 'bk-index-'));
  assert.equal(indexSize(root), 0);
  writeFileSync(join(root, 'index.md'), 'four');
  assert.equal(indexSize(root), 4);
  assert.equal(indexSize(join(root, 'index.md')), null);
});

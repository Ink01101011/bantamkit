// What the workflow tools cost on every request.
import './_sandbox.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { MCP_TOOLS, fromManifest } = await import('../dist/mcp/server.js');

const LIMITS = { description: 8497, inputSchema: 16070, outputSchema: 8071 };

test('all served texts of the workflow tools stay within the limits', () => {
  const names = MCP_TOOLS.filter((n) => n.startsWith('workflow_'));
  assert.equal(names.length, 6);
  for (const [field, limit] of Object.entries(LIMITS)) {
    const bytes = names.reduce((sum, name) => {
      const value = fromManifest(name)[field];
      return sum + Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value));
    }, 0);
    assert.ok(bytes <= limit, `${field}: ${bytes} > ${limit}`);
  }
});

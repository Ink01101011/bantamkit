// J105-BA7: what the workflow tools and the old names cost on every request (spec section 2).
import './_sandbox.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { MCP_TOOLS, fromManifest } = await import('../dist/mcp/server.js');
const { RENAMED_TOOLS } = await import('../dist/mcp/workflowtools.js');

// the five Shiftwork tools took this much; six tools and five stubs may take no more
const LIMITS = { description: 8497, inputSchema: 16070, outputSchema: 8071 };

test('all served texts of the workflow tools and the old names stay within the limits', () => {
  const names = MCP_TOOLS.filter((n) => n.startsWith('workflow_') || n.startsWith('shiftwork_'));
  assert.equal(names.length, 11);
  assert.deepEqual(Object.keys(RENAMED_TOOLS).sort(), names.filter((n) => n.startsWith('shiftwork_')).sort());
  for (const [field, limit] of Object.entries(LIMITS)) {
    const bytes = names.reduce((sum, name) => {
      const value = fromManifest(name)[field];
      return sum + Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value));
    }, 0);
    assert.ok(bytes <= limit, `${field}: ${bytes} > ${limit}`);
  }
});

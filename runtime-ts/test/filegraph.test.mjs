/** The file access graph on Node (#316 J105-PT55), with the agent loop and a scripted client. */
import './_sandbox.mjs';

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { Agent, ToolDef } from '../dist/agent.js';
import { Message, Response, Tool, ToolCall, Usage } from '../dist/client.js';
import { FileAccessGraph } from '../dist/filegraph.js';

const call = (name, args, id) => new ToolCall(id, name, args);
const says = (content, calls = []) => new Response(new Message('assistant', content, calls), new Usage(10, 5));
const reader = (name, handler) => new ToolDef(new Tool(name, 'd', { type: 'object' }), handler);

test('a repeat read in a run is collapsed, a changed one annotated, and file_graph lists both', async () => {
  let body = 'alpha '.repeat(40);
  const answers = [
    says(null, [call('read_file', { path: 'a.txt' }, '1'), call('read_file', { path: './d/../a.txt' }, '2')]),
    says(null, [call('write', {}, '3'), call('late', { path: 'a.txt' }, '4'), call('file_graph', {}, '5')]),
    says('done'),
  ];
  const client = { async chat() { return answers.shift(); } };
  const graph = new FileAccessGraph({ read_file: 'path', late: 'path' });
  const agent = new Agent(client, { tools: [reader('read_file', async () => body)] });
  graph.setup(agent);
  agent.registerTool(reader('write', () => { body = 'beta'; return 'ok'; }));
  agent.registerTool(reader('late', () => body));
  const seen = (await agent.run('q')).messages.filter((m) => m.role === 'tool').map((m) => m.content);
  assert.equal(seen[0], 'alpha '.repeat(40));
  assert.match(seen[1], /^\[file-graph\] a\.txt unchanged since your last read — 240 bytes not repeated \(read #2 via read_file\)$/);
  assert.equal(seen[3], '[file-graph] read #3 of a.txt via late — CHANGED since your last read\nbeta');
  assert.equal(seen[4], 'a.txt — 3 read(s) via late, changed');
  assert.equal(graph.accounting.recorded_reader_calls, 3);
  assert.equal(graph.accounting.collapsed_calls, 1);
  assert.ok(graph.accounting.query_bytes > graph.accounting.query_setup_bytes);
});

test('the saved ledger is one line in the form json.dumps writes, and loads back', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'filegraph-'));
  const graph = new FileAccessGraph({ r: 'path' }, true, true, false);
  const agent = new Agent(null, { tools: [reader('r', () => 'x')] });
  graph.setup(agent);
  await agent.tools[0].handler({ path: 'ก' });
  const saved = join(dir, 'ledger.json');
  graph.save(saved);
  assert.equal(
    readFileSync(saved, 'utf8'),
    '[{"path": "\\u0e01", "tool": "r", "digest": "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881", "count": 1, "changed": false}]',
  );
  const restored = new FileAccessGraph();
  restored.load(saved);
  assert.equal(restored.render(), 'ก — 1 read(s) via r, unchanged');
  writeFileSync(saved, '[{"path": "b", "tool": "r", "digest": "d"}, {"path": "c"}]');
  assert.throws(() => restored.load(saved), {
    name: 'TypeError',
    message: "FileRead.__init__() missing 2 required positional arguments: 'tool' and 'digest'",
  });
  assert.equal(restored.reads.get('b').count, 1);
});

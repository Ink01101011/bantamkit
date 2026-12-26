// `Memory.batch`, the pin it holds (`MemoryStore.enterSnapshot`) and `Memory.setup` (#316 PT57).
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { Memory } from '../dist/memory/component.js';
import { MemoryStore } from '../dist/memory/store.js';

const WHAT = 'port the database listens on';
const save = (memory, body) => memory.save('project', 'db-port', WHAT, body);
const bodyOf = (memory) => memory.recall('database port', 1).split('\n').at(-1);

function inTemp(run) {
  const root = mkdtempSync(join(tmpdir(), 'memory-batch-'));
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('recall, save, recall in one batch, nested, then a throw', () =>
  inTemp((root) => {
    const memory = new Memory(join(root, 'mem'));
    save(memory, '5432');
    assert.throws(
      () =>
        memory.batch(() => {
          assert.equal(bodyOf(memory), '5432');
          save(memory, '6543');
          memory.batch(() => assert.equal(bodyOf(memory), '5432'));
          assert.equal(bodyOf(memory), '5432');
          throw new Error('boom');
        }),
      /boom/,
    );
    assert.equal(bodyOf(memory), '6543');
    assert.equal(memory.batch(() => 7), 7);
  }));

test('a read-only layer stays live inside a batch', () =>
  inTemp((root) => {
    const profile = new MemoryStore(join(root, 'profile'));
    profile.save('user', 'editor', 'which editor the user prefers', 'vim');
    const memory = Memory.layeredForEval(join(root, 'project'), join(root, 'profile'));
    memory.batch(() => {
      profile.save('user', 'editor', 'which editor the user prefers', 'emacs');
      assert.match(memory.recall('preferred editor'), /emacs/);
    });
  }));

test('a recall in a batch does not repair the pinned fact over the save', () =>
  inTemp((root) => {
    const memory = new Memory(join(root, 'mem'));
    save(memory, '5432');
    const path = join(root, 'mem', 'facts', 'db-port.md');
    writeFileSync(path, readFileSync(path, 'utf8').replace('last_recalled: null', "last_recalled: '2026-01-01'"));
    memory.batch(() => {
      save(memory, '6543');
      assert.equal(bodyOf(memory), '5432');
    });
    assert.match(readFileSync(path, 'utf8'), /6543/);
  }));

test('setup registers the three tools, the batch scope and the memory skill', () =>
  inTemp((root) => {
    const memory = new Memory(join(root, 'mem'));
    const tools = {};
    const scopes = [];
    const system = [];
    memory.setup({
      registerTool: (name, handler) => (tools[name] = handler),
      addBatchScope: (scope) => scopes.push(scope),
      addSystem: (text) => system.push(text),
    });
    assert.deepEqual(Object.keys(tools), ['memory_save', 'memory_recall', 'memory_compact']);
    assert.match(tools.memory_save('project', 'db-port', WHAT, '5432'), /db-port/);
    assert.match(tools.memory_recall('database port'), /5432/);
    assert.match(tools.memory_compact(), /nothing archived/);
    assert.equal(
      scopes[0](() => {
        save(memory, '6543');
        return bodyOf(memory);
      }),
      '5432',
    );
    assert.equal(system.length, 1);
  }));

test('layeredForEval refuses an unknown engine', () =>
  inTemp((root) =>
    assert.throws(() => Memory.layeredForEval(join(root, 'p'), join(root, 'q'), 'v9'), {
      message: "unknown engine: 'v9'",
    }),
  ));

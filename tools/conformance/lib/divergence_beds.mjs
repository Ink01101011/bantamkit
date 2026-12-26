/**
 * The beds and calls of the `memory-divergence` suite (#316, J103-K1), and the Node half of its
 * dispatcher. The Python half is `tools/conformance/ref/divergence_ref.py`; both answer the same
 * call list over the same files, so a case is one call's two answers.
 *
 * `buildBeds(root)` writes every bed under `root` (removed first) and returns the calls; `seeded`
 * adds `n` seeded store PAIRS (`compare_stores` and both `read_store`s per pair). The seeded half is
 * also the J103-K1 sweep's corpus (COMMON 5), which is why it lives here and not in the suite.
 *
 * A call is `{ fn, ...args, env?, cwd? }`: `env` maps a variable to a value or `null` (unset) for
 * the one call; `cwd` is the directory the call runs in. Every path is absolute and under `root`.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ENV_KEYS = ['HOME', 'USERPROFILE', 'BANTAMKIT_MEMORY_DIR', 'BANTAMKIT_NATIVE_MEMORY'];

/** A fact file in the shape `MemoryStore` writes. */
export function bantamkitText({ name, description = 'd', type = 'project', body = 'b', extra = '' }) {
  return `---\nname: ${name}\ndescription: ${description}\ntype: ${type}\ncreated: '2026-08-01'\nlast_recalled: '2026-08-22'\nlinks: []\n${extra}---\n\n${body}\n`;
}

/** A fact file in Claude Code's native shape (`type` under `metadata:`). */
export function nativeText({ name, description = 'd', type = 'project', body = 'b' }) {
  return (
    `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  node_type: memory\n  type: ${type}\n` +
    `  originSessionId: 7f42d69f-cc87-4cd9-9389-61c3255db547\n  modified: 2026-08-17T15:22:51.374Z\n---\n\n${body}\n`
  );
}

/** Every directory under `root` made writable again, so `rmSync` can remove a `0o000` bed. */
function unlock(root) {
  if (!existsSync(root)) return;
  const walk = (p) => {
    let st;
    try {
      st = lstatSync(p);
    } catch {
      return;
    }
    if (!st.isDirectory()) return;
    try {
      chmodSync(p, 0o755);
    } catch {
      /* not ours */
    }
    for (const n of readdirSync(p)) walk(join(p, n));
  };
  walk(root);
}

export function removeBeds(root) {
  unlock(root);
  rmSync(root, { recursive: true, force: true });
}

function put(path, text) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

/** The seeded generator: the store suite's LCG (`seed * 1103515245 + 12345`, 31 bits). */
function lcg(seed) {
  let s = seed >>> 0;
  return (n) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s % n;
  };
}

const NAME_PARTS = ['deploy', 'index', 'memory', 'a', 'z', 'x1', 'steps', 'ok', 'b-2', 'gate'];
const NAME_ODD = ['ünï', 'ｆｕｌｌ', '\u{1F414}', 'MiX', 'k\u212A', 'tab\tname', ' pad ', 'q"uote', "a'b", '3'];
const DESCRIPTIONS = [
  'plain words',
  "it's quoted",
  '"double" and \'single\'',
  'back\\slash',
  'ünïcödé ｆｕｌｌ \u{1F414}',
  'trailing space   ',
  "'single quoted scalar'",
  '"esc \\u00e9 \\x41 \\t tab"',
  '"ctl \\x07 \\x85 \\u2028 \\ud800"',
  'a subject---',
  '123',
  'yes',
  '~',
  '',
  '"  padded  "',
];
const BODIES = ['b', 'body text', '  spaced body  \n\n', 'line one\nline two', 'ünï \u{1F414} body', '---\nlooks like a fence', ''];
const TYPES = ['user', 'feedback', 'project', 'reference', 'other'];

function seededName(r) {
  const base = NAME_PARTS[r(NAME_PARTS.length)];
  const roll = r(10);
  if (roll === 0) return NAME_ODD[r(NAME_ODD.length)];
  if (roll === 1) return `${base}-${NAME_ODD[r(NAME_ODD.length)]}`;
  return `${base}${r(4) === 0 ? '' : `-${r(6)}`}`;
}

function seededFile(r, name) {
  const description = DESCRIPTIONS[r(DESCRIPTIONS.length)];
  const body = BODIES[r(BODIES.length)];
  const type = TYPES[r(TYPES.length)];
  const roll = r(20);
  if (roll === 0) return 'no frontmatter at all\n';
  if (roll === 1) return `---\nname: ${name}\ndescription: &a anchored\ntype: ${type}\n---\n\nb\n`;
  if (roll === 2) return `---\ndescription: x\ntype: ${type}\n---\n\nb\n`;
  if (roll === 3) return `---\nname: ${name}\ndescription: x\n---\n\nb\n`;
  if (roll === 4) return Buffer.from([0x2d, 0x2d, 0x2d, 0x0a, 0xff, 0x0a]);
  if (roll === 5) return `---\r\nname: ${name}\r\ndescription: crlf\r\ntype: ${type}\r\n---\r\n\r\n${body}\r\n`;
  if (roll < 12) return nativeText({ name, description, type, body });
  return bantamkitText({ name, description, type, body });
}

function seededStore(r, dir, pool) {
  mkdirSync(dir, { recursive: true });
  const n = r(7);
  for (let i = 0; i < n; i += 1) {
    const name = pool[r(pool.length)];
    const nested = r(3) !== 0;
    const fileName = r(12) === 0 ? `${name}.MD` : r(15) === 0 ? `.${name}.md` : `${name}.md`;
    const at = nested ? join(dir, 'facts', fileName) : join(dir, fileName);
    if (fileName.includes('/') || fileName.includes('\0')) continue;
    put(at, seededFile(r, name));
  }
  const roll = r(8);
  if (roll === 0) put(join(dir, 'index.md'), '- [[deploy]] the roll-up\n');
  if (roll === 1) put(join(dir, 'MEMORY.md'), '# Memory index\n\n- [deploy](deploy.md)\n');
  if (roll === 2) put(join(dir, 'archive', 'old.md'), bantamkitText({ name: 'old' }));
}

/** `n` seeded store pairs under `root/seeded`, sharing a name pool so they overlap. */
export function seededCalls(root, n, seed = 20261212) {
  const r = lcg(seed);
  const calls = [];
  for (let i = 0; i < n; i += 1) {
    const pool = Array.from({ length: 1 + r(6) }, () => seededName(r));
    const a = join(root, 'seeded', `${i}`, 'a');
    const b = join(root, 'seeded', `${i}`, 'b');
    seededStore(r, a, pool);
    seededStore(r, b, pool);
    calls.push({ fn: 'compare_stores', a, b, label: `seeded/${i}` });
    calls.push({ fn: 'read_store', root: a, label: `seeded/${i}/a` });
    calls.push({ fn: 'read_store', root: b, label: `seeded/${i}/b` });
  }
  return calls;
}

/**
 * Every hand-built bed. Returns `{ calls, cleanup }`; `cleanup` restores the modes this changed.
 */
export function buildBeds(root, { seeded = 0 } = {}) {
  removeBeds(root);
  mkdirSync(root, { recursive: true });
  const calls = [];
  const locked = [];
  const lock = (p) => {
    chmodSync(p, 0o000);
    locked.push(p);
  };
  const call = (label, c) => calls.push({ ...c, label });

  // ---- parse_fact ----
  const pf = join(root, 'pf');
  const files = {
    bantamkit: bantamkitText({ name: 'deploy', description: 'how to ship' }),
    native: nativeText({ name: 'deploy', description: 'how to ship', type: 'feedback' }),
    both: `---\nname: both\ndescription: d\ntype: user\nmetadata:\n  type: feedback\n---\n\nb\n`,
    neither: `---\nname: neither\ndescription: d\nmetadata:\n  node_type: memory\n---\n\nb\n`,
    'type-not-text': `---\nname: t\ndescription: d\ntype: 5\nmetadata:\n  type: user\n---\n\nb\n`,
    'metadata-scalar': `---\nname: m\ndescription: d\nmetadata: 5\n---\n\nb\n`,
    'metadata-type-not-text': `---\nname: m\ndescription: d\nmetadata:\n  type: [a]\n---\n\nb\n`,
    'no-fences': 'just a note\nno frontmatter here\n',
    'one-fence': '---\nname: x\n',
    'not-at-top': `intro line\n---\nname: x\ndescription: d\ntype: user\n---\n\nb\n`,
    'blank-head': `  \n---\nname: x\ndescription: d\ntype: user\n---\n\nb\n`,
    'non-mapping-list': `---\n- a\n- b\n---\n\nb\n`,
    'non-mapping-scalar': `---\njust words\n---\n\nb\n`,
    'empty-frontmatter': `---\n---\n\nb\n`,
    'comment-frontmatter': `---\n# only a comment\n---\n\nb\n`,
    'no-name': `---\ndescription: d\ntype: user\n---\n\nb\n`,
    'blank-name': `---\nname: '   '\ndescription: d\ntype: user\n---\n\nb\n`,
    'int-name': `---\nname: 123\ndescription: d\ntype: user\n---\n\nb\n`,
    'bool-name': `---\nname: yes\ndescription: d\ntype: user\n---\n\nb\n`,
    'padded-name': `---\nname: '  spaced  '\ndescription: d\ntype: user\n---\n\n  padded body \u3000\n\n`,
    'int-description': `---\nname: x\ndescription: 42\ntype: user\n---\n\nb\n`,
    'list-description': `---\nname: x\ndescription: [a, b]\ntype: user\n---\n\nb\n`,
    'quote-description': `---\nname: x\ndescription: "it's \\"both\\" \\\\ back"\ntype: user\n---\n\nb\n`,
    'surrogate-description': `---\nname: x\ndescription: "lone \\ud800 and \\udc80"\ntype: user\n---\n\nb\n`,
    'control-description': `---\nname: x\ndescription: "bell \\x07 nel \\x85 ls \\u2028 zw \\u200b"\ntype: user\n---\n\nb\n`,
    'astral-name': `---\nname: "\u{1F414} hen"\ndescription: ｆｕｌｌ\ntype: user\n---\n\nb\n`,
    crlf: `---\r\nname: crlf\r\ndescription: d\r\ntype: user\r\n---\r\n\r\nbody\r\nline\r\n`,
    cr: `---\rname: cr\rdescription: d\rtype: user\r---\r\rbody\r`,
    bom: `\ufeff---\nname: bom\ndescription: d\ntype: user\n---\n\nb\n`,
    anchor: `---\nname: a\ndescription: &x d\ntype: project\n---\n\nb\n`,
    tag: `---\nname: a\ndescription: !!str d\ntype: project\n---\n\nb\n`,
    'flow-mapping': `---\nname: a\ndescription: d\ntype: project\nmetadata: {type: user}\n---\n\nb\n`,
    'bad-date': `---\nname: a\ndescription: d\ntype: project\ncreated: 2001-02-30\n---\n\nb\n`,
    'description-dashes': `---\nname: dash\ndescription: a subject---\ntype: project\n---\n\nb\n`,
    'link-dashes': `---\nname: deep\ndescription: d\ntype: project\nlinks:\n- x---\n---\n\nb\n`,
    'body-fence': `---\nname: x\ndescription: d\ntype: user\n---\n\nbody\n---\nmore\n`,
    'block-scalar': `---\nname: x\ndescription: |\n  two\n  lines\ntype: user\n---\n\nb\n`,
    'nested-native': `---\nname: n\ndescription: d\nmetadata:\n  type: user\n  links:\n    - a\n---\n\nb\n`,
  };
  for (const [k, text] of Object.entries(files)) {
    put(join(pf, `${k}.md`), text);
    call(`parse_fact ${k}`, { fn: 'parse_fact', path: join(pf, `${k}.md`) });
  }
  put(join(pf, 'undecodable.md'), Buffer.from([0x2d, 0x2d, 0x2d, 0x0a, 0x6e, 0xff, 0xfe, 0x0a]));
  call('parse_fact undecodable bytes', { fn: 'parse_fact', path: join(pf, 'undecodable.md') });
  put(join(pf, 'truncated.md'), Buffer.from([0x2d, 0x2d, 0x2d, 0x0a, 0xe2, 0x82]));
  call('parse_fact truncated UTF-8', { fn: 'parse_fact', path: join(pf, 'truncated.md') });
  mkdirSync(join(pf, 'dir.md'), { recursive: true });
  call('parse_fact a directory', { fn: 'parse_fact', path: join(pf, 'dir.md') });
  call('parse_fact a missing file', { fn: 'parse_fact', path: join(pf, 'missing.md') });
  call('parse_fact a path spelled with // and ./ and a trailing /', {
    fn: 'parse_fact',
    path: `${pf}//./bantamkit.md/`,
  });
  put(join(pf, 'locked.md'), files.bantamkit);
  chmodSync(join(pf, 'locked.md'), 0o000);
  call('parse_fact an unreadable file', { fn: 'parse_fact', path: join(pf, 'locked.md') });
  symlinkSync(join(pf, 'nowhere.md'), join(pf, 'dangling.md'));
  call('parse_fact a dangling symlink', { fn: 'parse_fact', path: join(pf, 'dangling.md') });
  symlinkSync(join(pf, 'native.md'), join(pf, 'linked.md'));
  call('parse_fact a symlink to a native fact', { fn: 'parse_fact', path: join(pf, 'linked.md') });

  // ---- read_store ----
  const rs = join(root, 'rs');
  call('read_store a missing root raises', { fn: 'read_store', root: join(rs, 'missing') });
  put(join(rs, 'a-file'), 'not a directory\n');
  call('read_store a file as the root raises', { fn: 'read_store', root: join(rs, 'a-file') });
  {
    const s = join(rs, 'index');
    put(join(s, 'index.md'), '- [[deploy]] the roll-up\n');
    put(join(s, 'facts', 'index.md'), bantamkitText({ name: 'index', description: 'a fact called index' }));
    put(join(s, 'facts', 'deploy.md'), bantamkitText({ name: 'deploy' }));
    call('read_store a generated index.md beside a fact named index', { fn: 'read_store', root: s });
  }
  {
    const s = join(rs, 'flat-index-fact');
    put(join(s, 'index.md'), nativeText({ name: 'index' }));
    put(join(s, 'MEMORY.md'), '# Memory index\n\n- [index](index.md)\n');
    put(join(s, 'memory.md'), '---\nbroken: [\n---\n');
    call('read_store a flat fact named index, a MEMORY.md roll-up and a corrupt memory.md', { fn: 'read_store', root: s });
  }
  {
    const s = join(rs, 'dupes');
    put(join(s, 'deploy.md'), nativeText({ name: 'deploy', body: 'flat' }));
    put(join(s, 'facts', 'deploy.md'), bantamkitText({ name: 'deploy', body: 'nested' }));
    put(join(s, 'facts', 'other.md'), bantamkitText({ name: 'deploy', body: 'second nested' }));
    put(join(s, 'facts', 'renamed.md'), bantamkitText({ name: 'not-the-file-name' }));
    call('read_store duplicate names, flat and nested', { fn: 'read_store', root: s });
  }
  {
    const s = join(rs, 'shapes');
    put(join(s, 'archive', 'old.md'), bantamkitText({ name: 'old' }));
    put(join(s, 'facts', 'archive', 'older.md'), bantamkitText({ name: 'older' }));
    put(join(s, 'facts', 'UPPER.MD'), bantamkitText({ name: 'upper' }));
    put(join(s, 'facts', 'Mixed.Md'), bantamkitText({ name: 'mixed' }));
    put(join(s, 'facts', '.hidden.md'), bantamkitText({ name: 'hidden' }));
    put(join(s, 'facts', 'notes.txt'), bantamkitText({ name: 'txt' }));
    put(join(s, 'facts', 'b.md'), bantamkitText({ name: 'b' }));
    put(join(s, 'facts', 'B.md'), bantamkitText({ name: 'B' }));
    put(join(s, 'facts', '\u{1F414}.md'), bantamkitText({ name: '\u{1F414}' }));
    put(join(s, 'facts', 'ｆｕｌｌ.md'), bantamkitText({ name: 'ｆｕｌｌ' }));
    put(join(s, 'facts', 'z.md'), bantamkitText({ name: 'z' }));
    mkdirSync(join(s, 'facts', 'adir.md'), { recursive: true });
    put(join(s, 'X.MD'), bantamkitText({ name: 'flat-upper' }));
    put(join(s, '.flat-hidden.md'), nativeText({ name: 'flat-hidden' }));
    call('read_store archive/ excluded, X.MD, .hidden.md, a directory named .md, code-point order', {
      fn: 'read_store',
      root: s,
    });
  }
  {
    const s = join(rs, 'facts-file');
    put(join(s, 'facts'), 'a file where facts/ belongs\n');
    put(join(s, 'flat.md'), bantamkitText({ name: 'flat' }));
    call('read_store a facts/ that is a file', { fn: 'read_store', root: s });
  }
  {
    const s = join(rs, 'facts-locked');
    put(join(s, 'flat.md'), bantamkitText({ name: 'flat' }));
    put(join(s, 'facts', 'n.md'), bantamkitText({ name: 'n' }));
    call('read_store an unlistable facts/', { fn: 'read_store', root: s });
    lock(join(s, 'facts'));
  }
  {
    const s = join(rs, 'root-locked');
    put(join(s, 'flat.md'), bantamkitText({ name: 'flat' }));
    call('read_store an unlistable root', { fn: 'read_store', root: s });
    lock(s);
  }
  {
    const s = join(rs, 'linked-facts');
    put(join(rs, 'elsewhere', 'e.md'), bantamkitText({ name: 'e' }));
    mkdirSync(s, { recursive: true });
    symlinkSync(join(rs, 'elsewhere'), join(s, 'facts'));
    symlinkSync(join(rs, 'nowhere.md'), join(s, 'dangling.md'));
    call('read_store a symlinked facts/ and a dangling flat link', { fn: 'read_store', root: s });
  }
  {
    const s = join(rs, 'empty');
    mkdirSync(s, { recursive: true });
    call('read_store an empty store', { fn: 'read_store', root: s });
    call('read_store a root spelled with a trailing / and //', { fn: 'read_store', root: `${s}//` });
  }

  // ---- compare_stores ----
  const cs = join(root, 'cs');
  const A = join(cs, 'a');
  const B = join(cs, 'b');
  put(join(A, 'facts', 'only-a.md'), bantamkitText({ name: 'only-a' }));
  put(join(B, 'only-b.md'), nativeText({ name: 'only-b' }));
  put(join(A, 'facts', 'body.md'), bantamkitText({ name: 'body', body: 'one ünï' }));
  put(join(B, 'body.md'), nativeText({ name: 'body', body: 'two \u{1F414}\u{1F414}' }));
  put(join(A, 'facts', 'desc.md'), bantamkitText({ name: 'desc', description: `"it's \\"q\\" \\\\ \\x07 \\ud800"` }));
  put(join(B, 'desc.md'), nativeText({ name: 'desc', description: 'ünïcödé ｆｕｌｌ' }));
  put(join(A, 'facts', 'ws.md'), bantamkitText({ name: 'ws', description: "'same   '" }));
  put(join(B, 'ws.md'), nativeText({ name: 'ws', description: "'  same'" }));
  put(join(A, 'facts', 'same.md'), bantamkitText({ name: 'same', body: '  same  ' }));
  put(join(B, 'same.md'), nativeText({ name: 'same', body: 'same' }));
  put(join(A, 'facts', 'both.md'), bantamkitText({ name: 'both', description: 'x', body: 'p' }));
  put(join(B, 'both.md'), nativeText({ name: 'both', description: 'y', body: 'q' }));
  put(join(B, 'broken.md'), 'no frontmatter\n');
  put(join(A, 'facts', 'broken.md'), Buffer.from([0xff]));
  call('compare_stores every category', { fn: 'compare_stores', a: A, b: B });
  call('compare_stores the other way round', { fn: 'compare_stores', a: B, b: A });
  const C = join(cs, 'clean');
  put(join(C, 'facts', 'same.md'), bantamkitText({ name: 'same', body: 'same' }));
  call('compare_stores a clean pair', { fn: 'compare_stores', a: C, b: join(B, '..', 'clean') });
  const E = join(cs, 'empty');
  mkdirSync(E, { recursive: true });
  call('compare_stores an empty store against one', { fn: 'compare_stores', a: E, b: C });
  call('compare_stores a missing B raises', { fn: 'compare_stores', a: A, b: join(cs, 'missing') });

  // ---- explain over hand-built reports: repr of every hostile description ----
  const hostile = [
    'plain',
    "it's",
    'say "hi"',
    'both \' and "',
    'back\\slash',
    'tab\tnl\ncr\r',
    'ünïcödé ｆｕｌｌ \u{1F414}',
    '\x00\x01\x1b\x7f',
    '\x80\x85\x9f\xa0\xad',
    '\u2028\u2029\u200b\ufeff\u3000',
    '\ud800 lone \udfff',
    '\ue000\u{F0000}',
    '\u0378 unassigned',
    '\u{1FAE8} newer',
    '\u{E0001}',
    '',
  ];
  call('explain the repr of hostile descriptions', {
    fn: 'explain',
    report: {
      a_root: '/a',
      b_root: '/b',
      a_count: 3,
      b_count: 4,
      only_in_a: ['x', '\u{1F414}'],
      only_in_b: [],
      body_differs: [{ name: 'b', a_path: '/a/b.md', b_path: '/b/b.md', a_bytes: 1, b_bytes: 22 }],
      description_differs: hostile.map((d, i) => ({ name: `d${i}`, a_path: `/a/d${i}.md`, b_path: `/b/d${i}.md`, a_description: d, b_description: hostile[(i + 1) % hostile.length] })),
      unparseable: [{ path: '/a/x.md', reason: 'malformed fact file /a/x.md: no frontmatter fences' }],
    },
  });
  call('explain a clean report', {
    fn: 'explain',
    report: { a_root: '/a', b_root: '/b', a_count: 0, b_count: 0, only_in_a: [], only_in_b: [], body_differs: [], description_differs: [], unparseable: [] },
  });

  // ---- store_availability ----
  const sa = join(root, 'sa');
  mkdirSync(join(sa, 'present'), { recursive: true });
  put(join(sa, 'present', 'x.md'), 'x\n');
  call('store_availability present', { fn: 'store_availability', root: join(sa, 'present') });
  mkdirSync(join(sa, 'empty'), { recursive: true });
  call('store_availability an empty directory is present', { fn: 'store_availability', root: join(sa, 'empty') });
  call('store_availability absent', { fn: 'store_availability', root: join(sa, 'absent') });
  symlinkSync(join(sa, 'nowhere'), join(sa, 'dangling'));
  call('store_availability a dangling symlink', { fn: 'store_availability', root: join(sa, 'dangling') });
  put(join(sa, 'file'), 'x\n');
  call('store_availability a file', { fn: 'store_availability', root: join(sa, 'file') });
  call('store_availability under a file', { fn: 'store_availability', root: join(sa, 'file', 'below') });
  mkdirSync(join(sa, 'unlistable'), { recursive: true });
  call('store_availability an unlistable directory', { fn: 'store_availability', root: join(sa, 'unlistable') });
  mkdirSync(join(sa, 'sealed', 'inner'), { recursive: true });
  call('store_availability under an untraversable directory', { fn: 'store_availability', root: join(sa, 'sealed', 'inner') });
  call('store_availability spelled with // and a trailing /', { fn: 'store_availability', root: `${sa}//present/` });
  lock(join(sa, 'unlistable'));
  lock(join(sa, 'sealed'));

  // ---- the roots ----
  const rt = join(root, 'rt');
  const home = join(rt, 'home');
  mkdirSync(home, { recursive: true });
  const unset = { BANTAMKIT_MEMORY_DIR: null, BANTAMKIT_NATIVE_MEMORY: null, HOME: home, USERPROFILE: home };
  // a checkout with its store, and a linked worktree of it
  const main = join(rt, 'main');
  mkdirSync(join(main, '.git', 'worktrees', 'wt'), { recursive: true });
  mkdirSync(join(main, '.bantamkit', 'memory', 'facts'), { recursive: true });
  mkdirSync(join(main, 'sub', 'deeper'), { recursive: true });
  const wt = join(rt, 'wt');
  mkdirSync(join(wt, 'src'), { recursive: true });
  put(join(wt, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'wt')}\n`);
  const rel = join(rt, 'relwt');
  mkdirSync(rel, { recursive: true });
  put(join(rel, '.git'), 'gitdir: ../main/.git/worktrees/wt\n');
  const odd = join(rt, 'oddgit');
  mkdirSync(odd, { recursive: true });
  put(join(odd, '.git'), 'not a gitdir line\n');
  const emptyGit = join(rt, 'emptygit');
  mkdirSync(emptyGit, { recursive: true });
  put(join(emptyGit, '.git'), '');
  const blankGitdir = join(rt, 'blankgitdir');
  mkdirSync(blankGitdir, { recursive: true });
  put(join(blankGitdir, '.git'), 'gitdir:\n');
  const noDotGit = join(rt, 'nodotgit');
  mkdirSync(noDotGit, { recursive: true });
  put(join(noDotGit, '.git'), `  gitdir:   ${join(rt, 'plain', 'gitdir')}  \r\n`);
  const crlfGit = join(rt, 'crlfgit');
  mkdirSync(crlfGit, { recursive: true });
  put(join(crlfGit, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'wt')}\r\n`);
  const lockedGit = join(rt, 'lockedgit');
  mkdirSync(lockedGit, { recursive: true });
  put(join(lockedGit, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'wt')}\n`);
  const badGit = join(rt, 'badgit');
  mkdirSync(badGit, { recursive: true });
  put(join(badGit, '.git'), Buffer.from([0x67, 0xff, 0x0a]));
  const nogit = join(rt, 'nogit', 'deep');
  mkdirSync(nogit, { recursive: true });
  const walked = join(rt, 'walked');
  mkdirSync(join(walked, '.bantamkit', 'memory'), { recursive: true });
  mkdirSync(join(walked, 'repo', '.git'), { recursive: true });
  mkdirSync(join(walked, 'repo', 'sub'), { recursive: true });
  const uni = join(rt, 'rép \u{1F414}.o~x');
  mkdirSync(join(uni, '.git'), { recursive: true });
  const pin = join(rt, 'pin');
  mkdirSync(join(pin, 'facts'), { recursive: true });
  put(join(rt, 'pinfile'), 'x\n');
  const starts = [
    ['the checkout', main],
    ['below the checkout', join(main, 'sub', 'deeper')],
    ['a linked worktree', join(wt, 'src')],
    ['a relative gitdir', rel],
    ['a .git file without gitdir:', odd],
    ['an empty .git file', emptyGit],
    ['a blank gitdir', blankGitdir],
    ['a gitdir with no .git component', noDotGit],
    ['a CRLF .git file', crlfGit],
    ['an unreadable .git file', lockedGit],
    ['an undecodable .git file', badGit],
    ['no .git anywhere', nogit],
    ['a store above the repo', join(walked, 'repo', 'sub')],
    ['a non-ASCII checkout', uni],
    ['a start spelled with //', `${main}//sub/./deeper/`],
  ];
  for (const [label, start] of starts) {
    call(`bantamkit_store_root from ${label}`, { fn: 'bantamkit_store_root', start, env: unset });
    call(`native_store_root from ${label}`, { fn: 'native_store_root', start, env: unset });
    call(`bantamkit_store_availability from ${label}`, { fn: 'bantamkit_store_availability', start, env: unset });
  }
  call('bantamkit_store_root from the cwd (start None)', { fn: 'bantamkit_store_root', start: null, env: unset, cwd: join(wt, 'src') });
  call('native_store_root from the cwd (start None)', { fn: 'native_store_root', start: null, env: unset, cwd: join(wt, 'src') });
  const pins = [
    ['a pin', pin],
    ['a relative pin', 'relative/pin'],
    ['a missing pin', join(rt, 'no-such-pin')],
    ['a pin that is a file', join(rt, 'pinfile')],
    ['a blank pin', ''],
    ['a pin spelled with //', `${rt}//pin/`],
    ['a ~ pin', '~'],
  ];
  for (const [label, value] of pins) {
    const env = { ...unset, BANTAMKIT_MEMORY_DIR: value };
    call(`bantamkit_store_root under ${label}`, { fn: 'bantamkit_store_root', start: main, env });
    call(`bantamkit_store_availability under ${label}`, { fn: 'bantamkit_store_availability', start: main, env });
  }
  for (const [label, value] of [
    ['an override', join(rt, 'native-here')],
    ['an override spelled with //', `${rt}//native-here/`],
    ['a blank override', ''],
    ['a relative override', 'rel/native'],
  ]) {
    call(`native_store_root under ${label}`, { fn: 'native_store_root', start: main, env: { ...unset, BANTAMKIT_NATIVE_MEMORY: value } });
  }
  call('native_store_root with HOME ending in /', { fn: 'native_store_root', start: main, env: { ...unset, HOME: `${home}/` } });
  call('native_store_root with HOME empty', { fn: 'native_store_root', start: main, env: { ...unset, HOME: '' } });
  // compare_stores with no stores named: the two discovered roots
  const nat = join(rt, 'native-store');
  put(join(nat, 'only-native.md'), nativeText({ name: 'only-native' }));
  put(join(main, '.bantamkit', 'memory', 'facts', 'only-bk.md'), bantamkitText({ name: 'only-bk' }));
  call('compare_stores with no arguments', { fn: 'compare_stores', a: null, b: null, start: null, env: { ...unset, BANTAMKIT_NATIVE_MEMORY: nat }, cwd: join(wt, 'src') });
  call('compare_stores with a start', { fn: 'compare_stores', a: null, b: null, start: join(main, 'sub'), env: { ...unset, BANTAMKIT_NATIVE_MEMORY: nat } });
  call('compare_stores with a pin', { fn: 'compare_stores', a: null, b: nat, start: main, env: { ...unset, BANTAMKIT_MEMORY_DIR: pin } });
  call('compare_stores with no native store', { fn: 'compare_stores', a: null, b: null, start: main, env: unset });
  chmodSync(join(lockedGit, '.git'), 0o000);

  if (seeded > 0) calls.push(...seededCalls(root, seeded));
  return { calls, cleanup: () => removeBeds(root) };
}

// ------------------------------------------------------------------------------ the Node half

/** `{error, message}` for a Node error, in `divergence_ref.py`'s vocabulary. */
function nodeError(e, k) {
  let kind;
  if (e instanceof k.MemoryValidationError) kind = 'MemoryValidationError';
  else if (e instanceof k.PyOSError) kind = 'OSError';
  else if (e instanceof k.PyUnicodeDecodeError) kind = 'UnicodeDecodeError';
  else if (e instanceof k.PyRuntimeError) kind = 'RuntimeError';
  else kind = e?.constructor?.name ?? typeof e;
  return { error: kind, message: e instanceof Error ? e.message : String(e) };
}

const fact = (f) => ({ name: f.name, description: f.description, type: f.type, body: f.body, shape: f.shape, path: f.path });
const bad = (u) => ({ path: u.path, reason: u.reason });
const availability = (a) => ({ root: a.root, state: a.state, reason: a.reason, present: a.present });
const report = (r) => ({
  a_root: r.aRoot,
  b_root: r.bRoot,
  a_count: r.aCount,
  b_count: r.bCount,
  only_in_a: [...r.onlyInA],
  only_in_b: [...r.onlyInB],
  body_differs: r.bodyDiffers.map((d) => ({ name: d.name, a_path: d.aPath, b_path: d.bPath, a_bytes: d.aBytes, b_bytes: d.bBytes })),
  description_differs: r.descriptionDiffers.map((d) => ({
    name: d.name,
    a_path: d.aPath,
    b_path: d.bPath,
    a_description: d.aDescription,
    b_description: d.bDescription,
  })),
  unparseable: r.unparseable.map(bad),
  clean: r.clean,
  summary: r.summary(),
  explain: r.explain(),
});

function built(dv, rep) {
  return new dv.DivergenceReport(
    rep.a_root,
    rep.b_root,
    rep.a_count,
    rep.b_count,
    [...rep.only_in_a],
    [...rep.only_in_b],
    rep.body_differs.map((d) => new dv.BodyDiff(d.name, d.a_path, d.b_path, d.a_bytes, d.b_bytes)),
    rep.description_differs.map((d) => new dv.DescriptionDiff(d.name, d.a_path, d.b_path, d.a_description, d.b_description)),
    rep.unparseable.map((u) => new dv.UnparseableFact(u.path, u.reason)),
  );
}

function answer(dv, c) {
  switch (c.fn) {
    case 'parse_fact':
      return fact(dv.parseFact(c.path));
    case 'read_store': {
      const [facts, unparseable] = dv.readStore(c.root);
      return [facts.map(fact), unparseable.map(bad)];
    }
    case 'compare_stores':
      return report(dv.compareStores(c.a ?? null, c.b ?? null, c.start ?? null));
    case 'store_availability':
      return availability(dv.storeAvailability(c.root));
    case 'bantamkit_store_availability':
      return availability(dv.bantamkitStoreAvailability(c.start ?? null));
    case 'bantamkit_store_root':
      return { type: 'PosixPath', path: dv.bantamkitStoreRoot(c.start ?? null) };
    case 'native_store_root':
      return { type: 'PosixPath', path: dv.nativeStoreRoot(c.start ?? null) };
    case 'explain': {
      const r = built(dv, c.report);
      return { clean: r.clean, summary: r.summary(), explain: r.explain() };
    }
    default:
      throw new Error(`unknown fn ${c.fn}`);
  }
}

/**
 * Node's answers to `calls`, from `runtimeTs`'s `dist`, each call under its own `env` and `cwd`
 * (restored after it). The `{type: 'PosixPath'}` of a root is the Python side's type name: Node
 * returns a string, and the Python API a `Path` (owner ruling Q3b), so the type is not compared.
 */
export async function nodeAnswers(runtimeTs, calls) {
  const at = (p) => import(pathToFileURL(join(runtimeTs, 'dist', ...p.split('/'))).href);
  const dv = await at('memory/divergence.js');
  const { MemoryValidationError } = await at('memory/store.js');
  const { PyOSError, PyUnicodeDecodeError, PyRuntimeError } = await at('memory/pyfs.js');
  const kinds = { MemoryValidationError, PyOSError, PyUnicodeDecodeError, PyRuntimeError };
  return calls.map((c) => {
    const saved = Object.fromEntries(Object.keys(c.env ?? {}).map((k) => [k, process.env[k]]));
    const cwd = process.cwd();
    try {
      for (const [k, v] of Object.entries(c.env ?? {})) {
        if (v === null) delete process.env[k];
        else process.env[k] = v;
      }
      if (c.cwd) process.chdir(c.cwd);
      try {
        return answer(dv, c);
      } catch (e) {
        return nodeError(e, kinds);
      }
    } finally {
      process.chdir(cwd);
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
}

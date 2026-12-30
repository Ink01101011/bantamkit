/** The rule `scripts/prune-declarations.mjs` applies to the declarations it keeps, on made-up sources. */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { stripComments, stripPrivateComments } from '../scripts/prune-declarations.mjs';

const inClass = (...lines) => ['export declare class A {', ...lines.map((l) => `    ${l}`), '}', ''].join('\n');

test('the comments of a private field, method and accessor go, the members stay', () => {
  const before = inClass(
    '/** the field */',
    'private field;',
    '/**',
    ' * The method.',
    ' */',
    'private method;',
    '/** read */',
    'private get value();',
    '/** write */',
    'private set value(v);',
    '/** static one */',
    'private static made;',
  );
  const after = inClass('private field;', 'private method;', 'private get value();', 'private set value(v);', 'private static made;');
  assert.equal(stripPrivateComments(before), after);
});

test('a `#` member loses its comment too', () => {
  assert.equal(stripPrivateComments(inClass('/** hidden */', '#private;')), inClass('#private;'));
});

test('a public constructor and its parameters keep their comments; the private members they made do not', () => {
  const before = inClass('/** held */', 'private readonly root;', '/** Opens the root. */', 'constructor(root: string);');
  const after = inClass('private readonly root;', '/** Opens the root. */', 'constructor(root: string);');
  assert.equal(stripPrivateComments(before), after);
  assert.equal(stripPrivateComments(inClass('/** only from within */', 'private constructor();')), inClass('private constructor();'));
});

test('the word private in a comment, in a name or in a string changes nothing', () => {
  const text = [
    '/** A private note about the class. */',
    'export declare class A {',
    '    /** not private at all */',
    '    privateKey: string;',
    "    /** private is one of its values */",
    "    kind: 'private' | 'shared';",
    '    /** protected: a subclass reads it */',
    '    protected seen: number;',
    '}',
    '/** the private path */',
    'export declare function privatePath(): string;',
    'export interface B {',
    '    /** private */',
    '    private: boolean;',
    '}',
    '',
  ].join('\n');
  assert.equal(stripPrivateComments(text), text);
});

test('the public member after a private one keeps its comment', () => {
  const before = inClass('/** a */', 'private a;', '/** b */', 'b(): void;');
  assert.equal(stripPrivateComments(before), inClass('private a;', '/** b */', 'b(): void;'));
});

test('every comment before one private member goes, and a comment on the line of the member before stays', () => {
  const before = inClass('a: number; // about a', '/** first */', '/* second */', '// third', 'private b;', 'private c; // about c', 'd: number;');
  const after = inClass('a: number; // about a', 'private b;', 'private c; // about c', 'd: number;');
  assert.equal(stripPrivateComments(before), after);
});

test('CRLF line ends stay', () => {
  const crlf = (s) => s.replaceAll('\n', '\r\n');
  const before = crlf(inClass('/** a', ' */', 'private a;', '/** b */', 'b: number;'));
  assert.equal(stripPrivateComments(before), crlf(inClass('private a;', '/** b */', 'b: number;')));
});

test('a second pass finds nothing', () => {
  const once = stripPrivateComments(inClass('/** a */', 'private a;'));
  assert.equal(stripPrivateComments(once), once);
});

test('a file kept only for the types of another loses its comments and nothing else', () => {
  const text = [
    '/// <reference types="node" />',
    '/** The module. */',
    "import type { A } from './a.js';",
    '/**',
    ' * A shape.',
    ' */',
    'export interface B {',
    '    /** One. */',
    '    readonly one: A; // of A',
    "    two: '/* no comment */' | `// none ${string}`;",
    '}',
    'export declare function f(a: /* why */ A, b?: string): void;',
    '',
  ].join('\n');
  assert.equal(
    stripComments(text),
    [
      '/// <reference types="node" />',
      "import type { A } from './a.js';",
      'export interface B {',
      '    readonly one: A; ',
      "    two: '/* no comment */' | `// none ${string}`;",
      '}',
      'export declare function f(a:  A, b?: string): void;',
      '',
    ].join('\n'),
  );
  assert.equal(stripComments('export {};\n'), 'export {};\n');
});

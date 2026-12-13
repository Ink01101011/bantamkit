// J103-U4: a constructor in a class that extends Error. `super(...)` is its first statement and its
// only `super`; ES2022 order: the base constructor, then the class's fields, then the rest of the
// body. `probe()` answers the same lines on Node and on the compiled Python.

export class Base extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class Sub extends Base {}

export class Coded extends Error {
  readonly code: number;
  tag = 'field';
  seen: string;
  constructor(code: number, detail: string) {
    super('code ' + code + ': ' + detail);
    this.code = code;
    this.seen = this.tag + ' before the body';
  }
}

export class Empty extends Error {
  constructor() {
    super();
  }
}

export class Late extends Base {
  constructor(n: number) {
    super('late ' + n);
    this.name = 'Late!';
  }
}

export class Early extends Error {
  constructor(m: string, stop: boolean) {
    super(m);
    if (stop) {
      return;
    }
    this.name = 'Early';
  }
}

export class Extra extends Base {
  constructor(a: string, b: string) {
    super(a + '/' + b, b);
  }
}

function describe(label: string, e: Error): string {
  const own: string[] = [];
  if (e instanceof Coded) {
    own.push('code=' + e.code, 'tag=' + e.tag, 'seen=' + e.seen);
  }
  return [
    label,
    'message=' + e.message,
    'name=' + e.name,
    'String=' + String(e),
    'Error=' + (e instanceof Error),
    'Base=' + (e instanceof Base),
    'Sub=' + (e instanceof Sub),
    own.join(','),
  ].join(' | ');
}

function caught(make: () => Error): string {
  try {
    throw make();
  } catch (e) {
    if (e instanceof Sub) {
      return 'caught as Sub: ' + e.message;
    }
    if (e instanceof Base) {
      return 'caught as Base: ' + e.message;
    }
    if (e instanceof Error) {
      return 'caught as Error: ' + e.message;
    }
    return 'not caught';
  }
}

export function probe(): string[] {
  return [
    describe('Base', new Base('boom')),
    describe('Sub', new Sub('sub boom')),
    describe('Coded', new Coded(7, 'detail')),
    describe('Empty', new Empty()),
    describe('Late', new Late(3)),
    describe('Early stop', new Early('m', true)),
    describe('Early', new Early('m', false)),
    describe('Extra', new Extra('a', 'b')),
    describe('Base unicode', new Base('café ไทย')),
    describe('Base empty', new Base('')),
    caught(() => new Sub('x')),
    caught(() => new Base('y')),
    caught(() => new Coded(1, 'z')),
    caught(() => new Late(9)),
  ];
}

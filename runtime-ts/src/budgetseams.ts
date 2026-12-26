/**
 * The seam of `budget.ts` (#316 J105-PT52): the CPython operators and attribute access the governor
 * applies to values a caller hands it, and the client wrapper, which stands in for whatever client
 * that is. This file is NOT compiled: each export is an `[[adapter]]` row in
 * `tools/crabpot-bantamkit/crabpot.toml` whose Python half IS the CPython call (the wrapper's is
 * `bantamkit.budget._BudgetedClient`).
 *
 * FORCED: a JS number is a double, so past 2**53 a sum or a ceiling is the nearest double here and
 * exact on Python.
 */
import { pyTypeName } from './contractseams.js';

function builtinError(name: string, sentence: string): Error {
  const error = new Error(sentence);
  error.name = name;
  return error;
}

/** A bool, int or float as CPython's arithmetic reads it (`True` is 1), else null. */
function numeric(v: unknown): number | null {
  if (typeof v === 'boolean') return v ? 1 : 0;
  return typeof v === 'number' ? v : null;
}

function compared(op: string, a: unknown, b: unknown): [number, number] {
  const x = numeric(a);
  const y = numeric(b);
  if (x === null || y === null) {
    throw builtinError('TypeError', `'${op}' not supported between instances of '${pyTypeName(a)}' and '${pyTypeName(b)}'`);
  }
  return [x, y];
}

/** `a >= b` over numbers. */
export function pyAtLeast(a: unknown, b: unknown): boolean {
  const [x, y] = compared('>=', a, b);
  return x >= y;
}

/** `a < b` over numbers. */
export function pyBelow(a: unknown, b: unknown): boolean {
  const [x, y] = compared('<', a, b);
  return x < y;
}

/** `a * b` over numbers. */
export function pyTimes(a: unknown, b: unknown): unknown {
  const x = numeric(a);
  const y = numeric(b);
  if (x === null || y === null) {
    throw builtinError('TypeError', `unsupported operand type(s) for *: '${pyTypeName(a)}' and '${pyTypeName(b)}'`);
  }
  return x * y;
}

/** `getattr(object, name)`. */
export function pyGetAttr(object: unknown, name: string): unknown {
  if (typeof object === 'object' && object !== null && name in object) return (object as Record<string, unknown>)[name];
  throw builtinError('AttributeError', `'${pyTypeName(object)}' object has no attribute '${name}'`);
}

/** `setattr(object, name, value)`. */
export function pySetAttr(object: unknown, name: string, value: unknown): void {
  (object as Record<string, unknown>)[name] = value;
}

/** What the wrapper books a call against. */
export interface UsageLedger {
  /** A promise is awaited, so the next `allow` sees the call booked. */
  record(usage: unknown): void | Promise<void>;
}

type Chat = (...args: unknown[]) => Promise<{ usage: unknown }>;

/**
 * The recording point: every chat through the agent's client books its usage. A stand-in rather than
 * a subclass, because the thing being wrapped is whatever the caller handed the agent. What it does
 * not hold itself is read off the inner client at the moment of the read, so `seed`, `model` and
 * `_response_format_unsupported` are the inner client's, and a name the inner client lacks is
 * missing here too (`in` says so). A name written on the wrapper stays on the wrapper.
 */
export class BudgetedClient {
  readonly inner: unknown;
  readonly budget: UsageLedger;

  constructor(inner: unknown, budget: UsageLedger) {
    this.inner = inner;
    this.budget = budget;
    const held = inner as object;
    return new Proxy(this, {
      has: (own, name) => Reflect.has(own, name) || Reflect.has(held, name),
      get: (own, name) => {
        if (Reflect.has(own, name)) return Reflect.get(own, name, own) as unknown;
        const value: unknown = Reflect.get(held, name, held);
        // A method keeps its own `this`, as a bound method does.
        return typeof value === 'function' ? (value.bind(held) as unknown) : value;
      },
    });
  }

  async chat(...args: unknown[]): Promise<{ usage: unknown }> {
    const response = await (this.inner as { chat: Chat }).chat(...args);
    await this.budget.record(response.usage);
    return response;
  }
}

/** `inner` behind a wrapper that books on `budget`. */
export function budgetedClient(inner: unknown, budget: UsageLedger): unknown {
  return new BudgetedClient(inner, budget);
}

/** The client a wrapper holds; any other client itself. */
export function unwrappedClient(client: unknown): unknown {
  return client instanceof BudgetedClient ? client.inner : client;
}

// J103-UM5: the middle module of the fixture's chain, as `skillpropose.ts`: the exported kept
// `render`, which awaits its module's kept approves, which hand the sampler to the drafters'
// constructors and await the drafter module's kept exports `draft` and `improve`. `status` is a
// kept export with no Python public name (`public = "none"`).
import { EndpointDrafter, HostAgentDrafter, SamplingDrafter, count, draft, improve, note } from './drafter.js';
import type { ChainLink, Sampler } from './drafter.js';

const ACTIONS: readonly string[] = ['list', 'approve', 'tune'];

function arg(value: unknown, name: string): string | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    throw new TypeError(`${name} must be a string`);
  }
  return value;
}

// The chain is built in the kept body: a Promise-callable binding is handed only to a constructor
// that holds it for its kept methods.
async function approveProposal(target: string, endpoint: boolean, sampler: Sampler | null): Promise<string> {
  const chain: ChainLink[] = [];
  if (sampler !== null) {
    chain.push(new SamplingDrafter(sampler));
  }
  if (endpoint) {
    chain.push(new EndpointDrafter('m1'));
  }
  chain.push(new HostAgentDrafter());
  const out = await draft(target, chain);
  if (out.handoff) {
    return `handed off ${target} after [${out.unreachable.join(', ')}]`;
  }
  if (!out.ok) {
    return `the draft by ${out.drafter} did not pass the gate`;
  }
  return `installed ${target} by ${out.drafter}: ${out.text}`;
}

async function approveTune(target: string, endpoint: boolean, sampler: Sampler | null): Promise<string> {
  const chain: ChainLink[] = [];
  if (sampler !== null) {
    chain.push(new SamplingDrafter(sampler));
  }
  if (endpoint) {
    chain.push(new EndpointDrafter('m1'));
  }
  chain.push(new HostAgentDrafter());
  const out = await improve(['narrow', 'widen'], target, chain);
  if (out.handoff) {
    return `tune of ${target} handed off after [${out.unreachable.join(', ')}]`;
  }
  return `tuned ${target} by ${out.drafter}: ${out.text}`;
}

// Acts now and answers one message; a refusal is a sentence in it.
export async function render(actionIn: unknown, targetIn: unknown, endpoint: boolean, sampler: Sampler | null = null): Promise<string> {
  const action = arg(actionIn, 'action') ?? 'list';
  const target = arg(targetIn, 'target');
  if (!ACTIONS.includes(action)) {
    return `unknown action '${action}'; one of ${ACTIONS.join(', ')}`;
  }
  if (action === 'list') {
    return 'nothing is pending';
  }
  if (target === null) {
    return `action ${action} needs a target`;
  }
  note(`render ${action} ${target}`);
  try {
    if (action === 'approve') {
      return await approveProposal(target, endpoint, sampler);
    }
    return await approveTune(target, endpoint, sampler);
  } finally {
    note(`render end ${target}`);
  }
}

// A second request the host serves while the first waits on its sampling request.
export async function status(name: string, turns: number): Promise<string> {
  let n = 0;
  for (let i = 0; i < turns; i += 1) {
    n += await count(name, i);
  }
  return `status ${n}`;
}

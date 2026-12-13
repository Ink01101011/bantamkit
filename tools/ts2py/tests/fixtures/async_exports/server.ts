// J103-UM5: the first module of the fixture's chain, as `mcp/server.ts`: registration and the
// handlers. The handlers are host callbacks (`async def`s the host awaits on its own loop); each
// awaits ANOTHER module's kept export (`render`, imported under another name as the real one is,
// and `status`), so the whole chain down to the client's sampler runs on the host's loop.
import { createMessage, declared, onRequest } from './io.js';
import { note } from './drafter.js';
import { render as renderSkillPropose, status } from './render.js';

export class FixtureError extends Error {}

interface Req {
  name: string;
  action: string;
  text: string;
  turns: number;
  endpoint: boolean;
}

// A ticker: one log line per turn, so beside it the log places every other effect turn by turn.
async function tick(req: Req): Promise<string> {
  for (let i = 0; i < req.turns; i += 1) {
    note(`t${i}`);
    await null;
  }
  return `ticked ${req.turns}`;
}

// Sync, exported, erased: what Python's sync callers see is unchanged.
export function buildServer(host: unknown): number {
  // One sampling request; the answer's text, or null when it holds none.
  const sample = async (system: string, user: string): Promise<string | null> => {
    note(`sample ${user}`);
    const result = await createMessage(host, system, user);
    return result === '' ? null : result;
  };
  onRequest(host, 'propose', async (req: Req) => {
    if (req.name === 'bad') {
      throw new FixtureError(`unknown prompt ${req.name}`);
    }
    // Sampling is offered to the drafter only when the client declared it.
    const text = await renderSkillPropose(req.action, req.text, req.endpoint, declared(host) ? sample : null);
    note(`handler done ${req.name}`);
    return text;
  });
  onRequest(host, 'status', async (req: Req) => {
    return await status(req.name, req.turns);
  });
  onRequest(host, 'tick', tick);
  return 3;
}

/**
 * The server's one request to its client, `sampling/createMessage`, bound to the `prompts/get` it is
 * sent for. `mcpserver.py` has the same rules from its SDK: a cancelled request unwinds where it
 * waits, and the answer has no time limit.
 */
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';

import { SAMPLING_MAX_TOKENS } from '../skillpropose.js';

/**
 * A person may have to approve the request, so no limit of ours applies. The SDK always arms a timer
 * (60 s by default); this is the longest one `setTimeout` keeps, 24.8 days.
 */
const NO_LIMIT_MS = 2 ** 31 - 1;

/** What the reference's SDK gives as the reason, whatever the client's own was. */
const CANCELLED = 'caller cancelled';

/** Whether the request `signal` belongs to is cancelled, or its client gone. */
export const isOver = (server: Server, signal: AbortSignal) => (): boolean => signal.aborted || server.transport === undefined;

/**
 * Sends one sampling request and answers its text, or null when it holds none. `signal` is that of
 * the request being served.
 *
 * Once that request is cancelled, or the client is gone, the promise NEVER settles. A rejection would
 * not do: the drafter takes one as "unreachable", asks the next drafter and installs its draft.
 */
export function sampler(
  server: Server,
  signal: AbortSignal,
): (system: string, user: string) => Promise<string | null> {
  const mine = new AbortController();
  const abort = (): void => mine.abort(CANCELLED);
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  const over = isOver(server, signal);
  const never = new Promise<never>(() => {});

  return async (system, user) => {
    let content: { type?: string; text?: unknown };
    try {
      // `_meta: {}` is sent because the reference's SDK sends it on every request it makes; the
      // `skill-propose` wire case compares the request byte for byte.
      const result = await server.createMessage(
        {
          _meta: {},
          messages: [{ role: 'user', content: { type: 'text', text: user } }],
          systemPrompt: system,
          maxTokens: SAMPLING_MAX_TOKENS,
        },
        { signal: mine.signal, timeout: NO_LIMIT_MS },
      );
      content = result.content as { type?: string; text?: unknown };
    } catch (e) {
      if (over()) return never;
      throw e;
    }
    if (over()) return never;
    return content?.type === 'text' && typeof content.text === 'string' ? content.text : null;
  };
}

/** `work`, or a rejection as soon as `signal` aborts, so that the SDK forgets a request whose work
 *  never settles. It sends no answer to a cancelled request. */
export function unlessCancelled<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  const cancelled = new Promise<never>((_resolve, reject) => {
    const abort = (): void => reject(new Error(CANCELLED));
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
  return Promise.race([work, cancelled]);
}

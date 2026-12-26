/** Writes down in `home` that the units under `root` ended a run on this machine, as `workflow_complete` does. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { shiftworkPieces, WORK_LOG, workMarks } from '../dist/skillmine.js';

export function doneHere(home, root) {
  const lines = shiftworkPieces(root).map((piece) => {
    const [work, title] = workMarks(piece);
    return `${JSON.stringify({ ts: piece.ts, work, title })}\n`;
  });
  mkdirSync(join(home, '.bantamkit'), { recursive: true });
  writeFileSync(join(home, '.bantamkit', WORK_LOG), lines.join(''));
}

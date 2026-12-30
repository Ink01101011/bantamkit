/** Where a home keeps the learned skills, and the file each one is: known without the parser (`skillfile.ts`). */
import * as path from 'node:path';

export const SKILL_FILE = 'SKILL.md';

export const skillsRoot = (home: string): string => path.join(home, '.bantamkit', 'skills');

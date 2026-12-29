/**
 * `skillfile.ts`, loaded by the first skill or skills state that is read: most hooks and recalls meet none.
 * NOT COMPILED: the Python halves are in `tools/crabpot-bantamkit/adapters.py`.
 *
 * `require` of an ES module is Node 20.19 / 22.12; an older Node loads the module here.
 */
import { createRequire } from 'node:module';

import type { SkillDoc, SkillsState } from '../skillfile.js';

type SkillFile = typeof import('../skillfile.js');
let loaded: SkillFile | undefined;
if (!(process.features as { require_module?: boolean }).require_module) loaded = await import('../skillfile.js');
const load = createRequire(import.meta.url);
const skillFile = (): SkillFile => (loaded ??= load('../skillfile.js') as SkillFile);

/** `skillfile.ts`'s functions of these names. */
export const parseSkill = (text: string): SkillDoc => skillFile().parseSkill(text);
export const readState = (home: string): SkillsState => skillFile().readState(home);
export const validate = (doc: SkillDoc, dirname: string): string[] => skillFile().validate(doc, dirname);

/** Whether `e` is a refusal of one of them. */
export const isSkillFileError = (e: unknown): e is Error => e instanceof skillFile().SkillFileError;

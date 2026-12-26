/**
 * Layer 4: named tunable profiles. Policy numbers live in the asset pack, not in code.
 *
 * #316 J105-PT33: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/profile.py`; `bantamkit/profile.py` is its shim). A profile
 * is read by the pack's YAML reader (`contractdoc.parseAssetDocument`), so a profile outside its
 * subset is refused on both runtimes with a sentence naming the line.
 */
import { AssetNotFound, assetsRoot } from './assets.js';
import { parseAssetDocument } from './contractdoc.js';
import { pyInt, pyItem } from './contractseams.js';
import { BantamError } from './errors.js';
import { pyExists, pyJoin, pyReadText } from './memory/pyfs.js';

/** The keys every profile must hold, section by section, in the order they are checked. */
export const REQUIRED: Record<string, readonly string[]> = {
  agent: ['max_turns', 'observation_budget'],
  structured: ['max_retries'],
  schema_gate: ['max_attempts'],
  json_answer: ['max_attempts'],
  critique: ['max_rounds', 'evidence_budget'],
  token_budget: ['ceiling', 'optional_cutoff'],
  loop_guard: ['inject_at', 'warn_at'],
};

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The profile asset `profiles/<name>.yaml`, read on every call, with every required key present. */
export function loadProfile(name = 'default'): Record<string, unknown> {
  const path = pyJoin(assetsRoot(), 'profiles', `${name}.yaml`);
  if (!pyExists(path)) throw new AssetNotFound(`profile asset not found: ${path}`);
  const read: unknown = parseAssetDocument(pyReadText(path));
  // An empty profile holds no section; a list or a section that is no mapping holds no key.
  const data: Record<string, unknown> = isMapping(read) ? read : {};
  for (const [section, keys] of Object.entries(REQUIRED)) {
    const held: unknown = Object.hasOwn(data, section) ? data[section] : {};
    const missing = keys.filter((key) => !isMapping(held) || !Object.hasOwn(held, key));
    if (missing.length > 0) {
      throw new BantamError(`profile '${name}' section '${section}' missing key(s): ${missing.join(', ')}`);
    }
  }
  return data;
}

/** `load_profile()[section][key]`. */
export function profileValue(section: string, key: string): unknown {
  return pyItem(pyItem(loadProfile(), section), key);
}

/** The default profile's count at `section`, `key` (Python's `profile.default`). */
export function profileDefault(section: string, key: string): number {
  return pyInt(profileValue(section, key));
}

/**
 * The same lookup for the numbers that are fractions, not counts (Python's `default_float`).
 *
 * Separate from `profileDefault` rather than loosening it: every other caller wants a count, and an
 * accidental 0.75 -> 0 is exactly the kind of silent policy change this layer exists to prevent.
 */
export function profileDefaultFloat(section: string, key: string): number {
  const value = profileValue(section, key);
  if (typeof value !== 'number') throw new BantamError(`profile 'default' ${section}.${key} is not a number`);
  return value;
}

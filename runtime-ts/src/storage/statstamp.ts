/**
 * The stat reads the hot index makes on every refresh and a save makes of every fact, each answered
 * as the values it reads (#316 G4, J90-PF). Not compiled by `crabpot`: each function is an ADAPTER row
 * (`tools/crabpot-bantamkit/crabpot.toml`), answered in Python from `os.stat` or `os.lstat` without building the
 * `BigIntStats` object these build, so a held query's refresh costs the generated Python what
 * the hand-written index paid.
 */
import * as fs from '../osfs.js';

/** `${mtimeNs}:${size}:${ino}` of `fs.statSync(p, { bigint: true })`: the head's stamp. */
export function statStamp(p: string): string {
  const st = fs.statSync(p, { bigint: true });
  return `${st.mtimeNs}:${st.size}:${st.ino}`;
}

/** `fs.statSync(p, { bigint: true }).mtimeNs` as its decimal: a directory's stamp. */
export function statMtimeNs(p: string): string {
  return fs.statSync(p, { bigint: true }).mtimeNs.toString();
}

/**
 * `[mtimeNs.toString(), Number(size), isFile()]` of `fs.statSync(p, { bigint: true })`: what a
 * listing row reads of each file it states.
 */
export function statFile(p: string): [string, number, boolean] {
  const st = fs.statSync(p, { bigint: true });
  return [st.mtimeNs.toString(), Number(st.size), st.isFile()];
}

/**
 * `${dev}:${ino}:${size}:${mtimeNs}:${ctimeNs}` of the regular file at `p`; null for anything else, a
 * link among them. An edit in place that puts the size and the mtime back still moves the ctime.
 */
export function lstatStamp(p: string): string | null {
  try {
    const st = fs.lstatSync(p, { bigint: true });
    return st.isFile() ? `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}` : null;
  } catch {
    return null;
  }
}

/**
 * `[`${dev}:${ino}:${mtimeNs}:${ctimeNs}`, settled]` of what `p` names, links followed; null when it cannot
 * be stated. `settled`: both times are more than 2 s before now. A file system's clock may tick only every
 * few ms, so a stamp that is younger can stand over a second change.
 */
export function dirStamp(p: string): [string, boolean] | null {
  try {
    const st = fs.statSync(p, { bigint: true });
    const before = BigInt(Date.now() - 2000) * 1_000_000n;
    return [`${st.dev}:${st.ino}:${st.mtimeNs}:${st.ctimeNs}`, st.mtimeNs < before && st.ctimeNs < before];
  } catch {
    return null;
  }
}

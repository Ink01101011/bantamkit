function one(v: unknown): string { return String(v); }
function two(v: unknown, i: number): string { return String(v) + i; }
function none(): string { return 'n'; }
function three(v: unknown, i: number, z: unknown): string { return String(v) + i + String(z); }
function dflt(v: unknown, i: number = 7): string { return String(v) + i; }
export function viaFrom(x: string[]): string[] { return Array.from(x, one); }
export function viaMap(x: string[]): string[] { return x.map(one); }
export function guarded(x: string[]): string {
  try { return Array.from(x, one).join(','); } catch (e) { return 'caught'; }
}
export function f2(x: string[]): string[] { return Array.from(x, two); }
export function f0(x: string[]): string[] { return Array.from(x, none); }
export function f3(x: string[]): string[] { return Array.from(x, three); }
export function fd(x: string[]): string[] { return Array.from(x, dflt); }
export function a1(x: string[]): string[] { return Array.from(x, (v) => v + '!'); }
export function a2(x: string[]): string[] { return Array.from(x, (v, i) => v + i); }
export function a0(x: string[]): string[] { return Array.from(x, () => 'z'); }
export function ab(x: string[]): string[] { return Array.from(x, (v) => { const w = v + '?'; return w; }); }
export function st(x: string): string[] { return Array.from(x, one); }
export function se(x: string[]): string[] { return Array.from(new Set(x), two); }
export function mp(x: string[]): string[] { return Array.from(new Map(x.map((v, i) => [v, i])), ([k, n]) => k + n); }
export function al(n: number): number[] { return Array.from({ length: n }, (_, i) => i * 2); }

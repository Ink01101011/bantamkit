/**
 * Linux stamps a new file with the clock of its last timer tick, up to 10 ms behind `Date.now()`. A file made in
 * the same tick as the call that named it looks no newer, and stays. After `nextTick()` it looks newer.
 */
export function nextTick() {
  if (process.platform === 'linux') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
}

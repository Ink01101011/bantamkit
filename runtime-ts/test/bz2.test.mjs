/**
 * J105-PT46: `bz2.ts` against CPython's `bz2`. The small streams below were written by CPython;
 * the large and random ones are written by `python3` while the test runs (skipped without it).
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { Bz2DataError, Bz2OutputLimit, bz2Decompress, bz2DecompressStream } from '../dist/bz2.js';

const fixture = (b64) => Buffer.from(b64, 'base64');
const EMPTY = fixture('QlpoORdyRThQkAAAAAA=');
const ONE = fixture('QlpoMTFBWSZTWRmTm2sAAAABACAAIAAhGEaC7kinChIDMnNtYA==');
const HELLO = fixture('QlpoNTFBWSZTWabRXogAAA1RAAAQQAACRKAAMMAClQybGR5esjUfF3JFOFCQptFeiA==');
const FIRST = fixture('QlpoOTFBWSZTWaRjnbsAAACRgEAAASAcACAAIYAMAycu4u5IpwoSFIxzt2A=');
const SECOND = fixture('QlpoMTFBWSZTWSaKAjQAAAKBgA4BiAAgACIYaDAHAphdyRThQkCaKAjQ');
const ZEROS = fixture('QlpoOTFBWSZTWYOm7lMACApAgIAEABAACCAAMMwFSepxBgFAYB4u5IpwoSEHTdym');
const RUNS = fixture('QlpoOTFBWSZTWfiLyyYAAAREAH+AH/wgADFMmJkGRhXqADAIRorPEs8UmhCpAzCIFUMwdxECfi7kinChIfEXlkw=');

const DATA = { name: 'OSError', message: 'Invalid data stream' };
const SHORT = { name: 'ValueError', message: 'Compressed data ended before the end-of-stream marker was reached' };

const same = (out, expected) => assert.ok(Buffer.from(out).equals(Buffer.from(expected)));
const runs = Buffer.concat(Array.from({ length: 12 }, (_, i) => Buffer.alloc(i, 65 + i)));

test('CPython streams: empty, one byte, text, 1 MB of one byte, every run length, two streams', () => {
  same(bz2Decompress(new Uint8Array(0)), '');
  same(bz2Decompress(EMPTY), '');
  same(bz2Decompress(ONE), 'a');
  same(bz2Decompress(HELLO), 'hello hello hello\n'.repeat(3));
  same(bz2Decompress(ZEROS), Buffer.alloc(1 << 20, 'z'));
  same(bz2Decompress(RUNS), runs);
  same(bz2Decompress(Buffer.concat([FIRST, SECOND, EMPTY, ONE])), 'first seconda');
});

test('cut, flipped and trailing bytes answer as CPython does', () => {
  for (let n = 1; n < HELLO.length; n += 1) assert.throws(() => bz2Decompress(HELLO.subarray(0, n)), SHORT, `cut at ${n}`);
  for (const at of [0, 3, 4, 11, 20, HELLO.length - 3]) {
    const bad = Buffer.from(HELLO);
    bad[at] ^= 0x10;
    assert.throws(() => bz2Decompress(bad), DATA, `flip at ${at}`);
  }
  // Junk after a whole stream is ignored, as is a broken second stream; a cut one is not.
  same(bz2Decompress(Buffer.concat([FIRST, Buffer.from('junk')])), 'first ');
  const broken = Buffer.from(SECOND);
  broken[broken.length - 3] ^= 0x10;
  same(bz2Decompress(Buffer.concat([FIRST, broken])), 'first ');
  assert.throws(() => bz2Decompress(Buffer.concat([FIRST, Buffer.from('B')])), SHORT);
  assert.throws(() => bz2Decompress(Buffer.from('junk')), Bz2DataError);
});

test('one stream: eof and unused_data, as BZ2Decompressor', () => {
  const both = bz2DecompressStream(Buffer.concat([FIRST, SECOND]));
  same(both.data, 'first ');
  assert.equal(both.eof, true);
  same(both.unused, SECOND);
  const cut = bz2DecompressStream(FIRST.subarray(0, FIRST.length - 1));
  same(cut.data, 'first ');
  assert.equal(cut.eof, false);
  assert.equal(bz2DecompressStream(HELLO.subarray(0, 20)).data.length, 0);
});

test('the cap stops the decoding, over one block, one run and several streams', () => {
  same(bz2Decompress(ONE, 1), 'a');
  assert.throws(() => bz2Decompress(ONE, 0), Bz2OutputLimit);
  same(bz2Decompress(ZEROS, 1 << 20), Buffer.alloc(1 << 20, 'z'));
  assert.throws(() => bz2Decompress(ZEROS, (1 << 20) - 1), Bz2OutputLimit);
  assert.throws(() => bz2DecompressStream(ZEROS, 100), { name: 'Bz2OutputLimit', cap: 100 });
  assert.throws(() => bz2Decompress(Buffer.concat([FIRST, SECOND]), 11), Bz2OutputLimit);
  same(bz2Decompress(Buffer.concat([FIRST, SECOND]), 12), 'first second');
});

// Frames of (u32 length, plain, u32 length, stream).
const WRITER = `
import bz2, random, struct, sys, zlib
r = random.Random(105)
def frame(plain, stream):
    assert bz2.decompress(stream) == plain
    for part in (plain, stream):
        sys.stdout.buffer.write(struct.pack('<I', len(part)) + part)
def put(plain, level):
    frame(plain, bz2.compress(plain, level))
noise = r.randbytes(1 << 20)
for level in range(1, 10):
    put(noise[:150000] + b'ab' * 70000 + bytes(1000), level)
put(noise, 9)
put(noise, 1)
put(b'q' * (1 << 20), 1)
for i in range(500):
    n = r.choice((0, 1, r.randrange(40), r.randrange(3000), r.randrange(20000)))
    letters = bytes(r.sample(range(256), r.choice((1, 2, 4, 30, 256))))
    plain = bytearray()
    while len(plain) < n:
        plain += bytes((r.choice(letters),)) * r.choice((1, 1, 1, 2, 3, 4, 5, r.randrange(1, 600)))
    put(bytes(plain[:n]), r.randrange(1, 10))
# A randomised block, which CPython reads and no longer writes: compress the flipped bytes, set
# the bit, and put the CRC of the plain bytes where the two CRCs are.
reverse = bytes(int(f'{i:08b}'[::-1], 2) for i in range(256))
def crc(data):
    return int(f'{zlib.crc32(data.translate(reverse)):032b}'[::-1], 2)
gaps = (619, 720, 127, 481, 931, 816, 813, 233, 566, 247)
plain = bytearray()
while len(plain) < 5000:
    b = r.randrange(64) * 4
    if not plain or plain[-1] != b:
        plain.append(b)
flipped = bytearray(plain)
at = -2
for gap in gaps:
    at += gap
    if at < len(flipped):
        flipped[at] ^= 1
stream = bytearray(bz2.compress(bytes(flipped), 9))
stream[14] |= 0x80
bits = ''.join(f'{b:08b}' for b in stream)
old, new = f'{crc(bytes(flipped)):032b}', f'{crc(bytes(plain)):032b}'
assert bits.count(old) == 2
bits = bits.replace(old, new)
frame(bytes(plain), bytes(int(bits[i:i + 8], 2) for i in range(0, len(bits), 8)))
`;

const python = spawnSync('python3', ['-I', '-c', 'import bz2']).status === 0;

test('levels 1 to 9, 1 MB of noise, 500 random payloads and a randomised block', { skip: !python && 'no python3' }, () => {
  const run = spawnSync('python3', ['-I', '-c', WRITER], { maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, String(run.stderr));
  const all = run.stdout;
  let at = 0;
  const next = () => {
    const size = all.readUInt32LE(at);
    at += 4 + size;
    return all.subarray(at - size, at);
  };
  let cases = 0;
  while (at < all.length) {
    const plain = next();
    same(bz2Decompress(next()), plain);
    cases += 1;
  }
  assert.equal(cases, 513);
});

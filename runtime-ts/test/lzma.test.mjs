/**
 * J105-PT47: `lzma.ts` against CPython's `zipfile` and `lzma`. The small members below were written
 * by CPython's `zipfile` (`ZIP_LZMA`); the large and random ones are written, damaged and read by
 * `python3` while the test runs (skipped without it).
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { LzmaError, lzmaDecompress, lzmaZipHeader, lzmaZipMember } from '../dist/lzma.js';

const fixture = (b64) => Buffer.from(b64, 'base64');
const EMPTY = fixture('CQQFAF0AAIAAAIP/+///wAAAAA==');
const ONE = fixture('CQQFAF0AAIAAADDB+////+AAAAA=');
const HELLO = fixture('CQQFAF0AAIAAADQZSe6N6U9+IekYAxcK///901AA');
const ZEROS = fixture(
  'CQQFAF0AAIAAAD1v+7/+o7Fe5fg/sqomVfhocEFwFQ+N/R5MG4pCtxn0aRhxrmYjiopNL6MN2X+m44wjEVPgWRjFdYrid/i2lH8MasDedElk4ulcU7IE' +
    '2PdEDKtfDW1G6eXDdoi3llestk3haR1v+0uIEGxCy4g/XACP0E6vJiiUcR89jyThcJ6nI1/sKMuF0ZWYin4qkfIndfcZwAaYTZj92K/VkA/EJVP49ZE2' +
    'MQWlsO5vwXBNRwzRkRGqrWAdus6xJxhcWYbpZlJYvul2rFnk5VsFCPnH2q38+1Iq9+Uc3M///4IWAAA=',
);
const TEXT = 'hello hello hello\n'.repeat(3);

const CORRUPT = { name: 'LZMAError', message: 'Corrupt input data' };
const OPTIONS = { name: 'LZMAError', message: 'Invalid or unsupported options' };

const is = (out, data, eof, capped = false) => {
  assert.ok(Buffer.from(out.data).equals(Buffer.from(data)));
  assert.deepEqual([out.eof, out.capped], [eof, capped]);
};
const patched = (raw, at, value) => {
  const copy = Buffer.from(raw);
  copy[at] = value;
  return copy;
};

test('members of CPython: empty, one byte, text, 1 MB of one byte; junk after the end marker', () => {
  is(lzmaZipMember(EMPTY), '', true);
  is(lzmaZipMember(EMPTY, 0), '', true);
  is(lzmaZipMember(ONE), 'a', true);
  is(lzmaZipMember(HELLO), TEXT, true);
  is(lzmaZipMember(ZEROS, 1 << 20), Buffer.alloc(1 << 20, 'z'), true);
  is(lzmaZipMember(Buffer.concat([HELLO, Buffer.from('junk')])), TEXT, true);
});

test('the header: version, size of the properties, properties; too short is no data', () => {
  const header = lzmaZipHeader(HELLO);
  assert.deepEqual([header.version, [...header.props], header.dataAt], [[9, 4], [0x5d, 0, 0, 0x80, 0], 9]);
  for (let n = 0; n <= 9; n += 1) {
    assert.equal(lzmaZipHeader(HELLO.subarray(0, n)), null);
    is(lzmaZipMember(HELLO.subarray(0, n)), '', false);
  }
  is(lzmaZipMember(patched(HELLO, 0, 77)), TEXT, true);
  for (const size of [0, 4, 6]) assert.throws(() => lzmaZipMember(patched(HELLO, 2, size)), OPTIONS);
  // lc 8; lc + lp of 5; the first byte past the last valid one.
  for (const packed of [8, 4 + 9, 225]) assert.throws(() => lzmaZipMember(patched(HELLO, 4, packed)), OPTIONS);
});

test('cut members give the bytes before the cut; damaged ones are refused', () => {
  for (let n = 10; n < HELLO.length; n += 1) {
    const out = lzmaZipMember(HELLO.subarray(0, n));
    assert.equal(out.eof, false, `cut at ${n}`);
    assert.ok(TEXT.startsWith(Buffer.from(out.data).toString('latin1')), `cut at ${n}`);
  }
  assert.throws(() => lzmaZipMember(patched(HELLO, 9, 1)), CORRUPT);
  // The end marker is damaged and every byte before it is there: CPython refuses, cap or not.
  const marker = patched(HELLO, HELLO.length - 1, 1);
  assert.throws(() => lzmaZipMember(marker), CORRUPT);
  assert.throws(() => lzmaZipMember(marker, TEXT.length), LzmaError);
});

test('the cap stops the decoding, and the declared dictionary is not allocated', () => {
  is(lzmaZipMember(HELLO, 7), 'hello h', true, true);
  is(lzmaZipMember(HELLO, 0), '', true, true);
  const big = lzmaZipMember(ZEROS, 100);
  // Not at the end marker: the decoder stopped long before it.
  is(big, Buffer.alloc(100, 'z'), false, true);
  assert.ok(big.data.buffer.byteLength <= 100 + (1 << 16));
  const wide = Buffer.from(HELLO);
  wide.fill(0xff, 5, 9);
  const out = lzmaZipMember(wide, TEXT.length);
  is(out, TEXT, true);
  assert.ok(out.data.buffer.byteLength < 1 << 20);
  is(lzmaDecompress(HELLO.subarray(9), HELLO.subarray(4, 9)), TEXT, true);
});

// Frames of (u8 status, u32 cap, u32 length, member, u32 length, answer): status 0 = cut, 1 = end
// marker read, 2 = refused and the answer is the sentence.
const WRITER = `
import lzma, random, struct, sys, zipfile
r = random.Random(105)
def put(member, cap):
    d = zipfile.LZMADecompressor()
    try:
        out = d.decompress(member)[:cap]
        status = int(d.eof)
    except lzma.LZMAError as e:
        out, status = str(e).encode(), 2
    sys.stdout.buffer.write(struct.pack('<BII', status, cap, len(member)) + member + struct.pack('<I', len(out)) + out)
def pack(plain, lc, lp, pb, preset=6, dict_size=1 << 23):
    f = {'id': lzma.FILTER_LZMA1, 'preset': preset, 'lc': lc, 'lp': lp, 'pb': pb, 'dict_size': dict_size}
    props = lzma._encode_filter_properties(f)
    return struct.pack('<BBH', 9, 4, len(props)) + props + lzma.compress(plain, lzma.FORMAT_RAW, filters=[f])
noise = r.randbytes(1 << 20)
c = zipfile.LZMACompressor()
put(c.compress(noise) + c.flush(), len(noise))
text = b''.join(b'row %d,%d\\n' % (i, r.randrange(10 ** 6)) for i in range(70000))[:1 << 20]
c = zipfile.LZMACompressor()
put(c.compress(text) + c.flush(), len(text))
shapes = [(lc, lp, pb) for lc in range(5) for lp in range(5 - lc) for pb in range(5)]
for i in range(500):
    n = r.choice((0, 1, r.randrange(40), r.randrange(3000), r.randrange(20000)))
    letters = bytes(r.sample(range(256), r.choice((1, 2, 4, 30, 256))))
    plain = bytearray()
    while len(plain) < n:
        if plain and r.random() < .5:
            at = r.randrange(len(plain))
            plain += plain[at:at + r.randrange(1, 400)]
        else:
            plain += bytes(r.choice(letters) for _ in range(r.randrange(1, 30)))
    plain = bytes(plain[:n])
    member = pack(plain, *shapes[i % len(shapes)], r.randrange(10), r.choice((4096, 5000, 1 << 16, 1 << 23)))
    put(member, len(plain))
    put(member, len(plain) // 2)
    put(member[:r.randrange(len(member))], len(plain))
    for at in (r.randrange(4, len(member)), len(member) - 1 - r.randrange(6)):
        bad = bytearray(member)
        bad[at] ^= 1 << r.randrange(8)
        put(bytes(bad), len(plain))
    # A smaller dictionary than the member was written with: far distances are refused.
    put(member[:5] + struct.pack('<I', r.choice((0, 4095, 4097, 4111, 8200))) + member[9:], len(plain))
`;

const python = spawnSync('python3', ['-I', '-c', 'import lzma']).status === 0;

test('1 MB, 500 random payloads over every lc/lp/pb, whole and damaged, as zipfile', { skip: !python && 'no python3' }, () => {
  const run = spawnSync('python3', ['-I', '-c', WRITER], { maxBuffer: 256 * 1024 * 1024 });
  assert.equal(run.status, 0, String(run.stderr));
  const all = run.stdout;
  let at = 0;
  const next = () => {
    const size = all.readUInt32LE(at);
    at += 4 + size;
    return all.subarray(at - size, at);
  };
  const seen = [0, 0, 0];
  while (at < all.length) {
    const status = all[at];
    const cap = all.readUInt32LE(at + 1);
    at += 5;
    const member = next();
    const answer = next();
    const label = `${member.subarray(0, 40).toString('hex')} (${member.length} bytes), cap ${cap}`;
    if (status === 2) {
      assert.throws(() => lzmaZipMember(member, cap), { name: 'LZMAError', message: answer.toString() }, label);
    } else {
      const out = lzmaZipMember(member, cap);
      assert.ok(Buffer.from(out.data).equals(answer), label);
      assert.equal(out.eof, status === 1, label);
    }
    seen[status] += 1;
  }
  assert.equal(seen[0] + seen[1] + seen[2], 3002);
  assert.ok(Math.min(...seen) > 400, `${seen}`);
});

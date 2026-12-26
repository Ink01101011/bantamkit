"""Reference side of the `charsets` suite's stateful decoders (`statefulcharsets.ts`).

`{"codecs": [...], "count": N}` in; per codec N seeded byte strings (valid, cut, one byte
flipped, escape streams, noise) and what CPython answers for each: the `replace` text as
UTF-16 code units, and where `strict` stops and why.
"""

import hashlib
import json
import random
import sys

POOL = {
    "latin": "ab ~+-/\\=\n\r\t\x00\x0e\x0f\x1b¥‾áÀ£¢¬§±÷°",
    "greek": "αβγΔΩ‘’",
    "kana": "あいうアイウｱｲｳ｡ﾟ",
    "han": "亜唖娃阿中国一二丂𠀋𡈽䒑俱𪚲",
    "hangul": "가각힣ㄱㅏㅤ",
    "sym": "　、。＼〜‖−〒①㈱Ⅻ゚°か゚𛀀😀\ud800\udc00",
}
CHARS = "".join(POOL.values())
ESCAPES = [
    b"\x1b" + e
    for e in (
        b"(B", b"(J", b"(I", b"$@", b"$B", b"$A", b"$(C", b"$(D", b"$)C", b"$(O", b"$(P", b"$(Q",
        b".A", b".F", b".J", b".B", b".I", b".D", b"N", b"&@\x1b$B", b"&@", b"$", b"(", b")J", b")B",
        b"$)A", b"$(B", b"$.A", b"X", b"$$$$$$$$$$$$$$$$$", b"",
    )
] + [b"\x0e", b"\x0f", b"\n"]
HZ = [b"~{", b"~}", b"~~", b"~\n", b"~", b"~x", b"\n", b"0!", b" ", b"!", b"~{0!VP~}"]
UTF7 = [b"+", b"-", b"+-", b"A", b"AAA", b"2D3", b"2AA", b"3AA", b"ZeV", b"+2AA-", b"+3AA-",
        b"+AOk-", b"=", b"\\", b"~", b" ", b"/", b"\n", b"\x80", b"\x00"]


def stream(rng, codec):
    frags = HZ if codec == "hz" else UTF7 if codec == "utf_7" else ESCAPES
    out = b""
    for _ in range(rng.randrange(1, 9)):
        roll = rng.randrange(10)
        if roll < 4:
            out += rng.choice(frags)
        elif roll < 7:
            out += bytes(rng.randrange(0x21, 0x7F) for _ in range(rng.randrange(1, 7)))
        elif roll < 9:
            text = "".join(rng.choice(CHARS) for _ in range(rng.randrange(1, 6)))
            try:
                out += text.encode(codec, "replace")
            except (UnicodeError, RuntimeError):
                pass
        else:
            out += bytes(rng.randrange(256) for _ in range(rng.randrange(1, 4)))
    return out


def inputs(codec, count):
    rng = random.Random(f"105:{codec}")
    for k in range(count):
        data = stream(rng, codec)
        if k % 3 == 1 and data:
            data = data[: rng.randrange(len(data))]
        elif k % 3 == 2 and data:
            at = rng.randrange(len(data))
            data = data[:at] + bytes([data[at] ^ (1 << rng.randrange(8))]) + data[at + 1 :]
        yield data


DESIGNATIONS = {
    "iso2022_jp": [b"$B", b"$@", b"(J"],
    "iso2022_jp_1": [b"$B", b"$@", b"$(D", b"(J"],
    "iso2022_jp_2": [b"$B", b"$@", b"$(D", b"$A", b"$(C", b"(J"],
    "iso2022_jp_2004": [b"$(Q", b"$(P", b"$B"],
    "iso2022_jp_3": [b"$(O", b"$(P", b"$B"],
    "iso2022_jp_ext": [b"$B", b"$@", b"$(D", b"(J", b"(I"],
}


def every(codec):
    """Every pair each character set can read, and every short escape; the suite builds the same."""
    head = {"hz": [b"~{"], "utf_7": [b"+", b"+2AA"], "iso2022_kr": [b"\x1b$)C\x0e"]}.get(codec, [b""])
    for prefix in head:
        for a in range(256):
            for b in range(256):
                yield prefix + bytes([a, b])
    for mark in DESIGNATIONS.get(codec, []):
        for a in range(0x20, 0x80):
            for b in range(0x20, 0x80):
                yield b"\x1b" + mark + bytes([a, b])
    if codec.startswith("iso2022"):
        for first in b"()$.&":
            for b in range(0x20, 0x80):
                for c in range(0x20, 0x80):
                    yield bytes([0x1B, first, b, c])
        for g2 in (b"", b"\x1b.A", b"\x1b.F", b"\x1b.B"):
            for a in range(256):
                yield g2 + b"\x1bN" + bytes([a])


def units(text):
    return text.encode("utf-16-le", "surrogatepass").hex()


def answer(codec, data):
    try:
        text = data.decode(codec, "replace")
    except RuntimeError:
        return ["raise"]
    try:
        data.decode(codec)
    except UnicodeDecodeError as error:
        return [units(text), error.start, error.end, error.reason]
    except RuntimeError:
        return ["raise"]
    return [units(text)]


def sweep(codec):
    digest = hashlib.sha256()
    count = 0
    for data in every(codec):
        digest.update((json.dumps(answer(codec, data), separators=(",", ":")) + "\n").encode())
        count += 1
    return [count, digest.hexdigest()]


def main():
    payload = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    out = {}
    for codec in payload["codecs"]:
        rows = list(inputs(codec, payload["count"]))
        out[codec] = {"inputs": [r.hex() for r in rows], "answers": [answer(codec, r) for r in rows], "every": sweep(codec)}
    json.dump(out, sys.stdout)


if __name__ == "__main__":
    main()

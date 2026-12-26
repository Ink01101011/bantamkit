"""Counts what one call does on the file system (the Python half of counters.mjs). Installed only after the timed
runs; in a spawned process, `python counters.py -m module args` with BENCH_COUNT_FILE set. bytesRead is what was
taken from the OS (the raw file position at close, or what os.read returned)."""

import atexit
import builtins
import io
import json
import os
import re
import sys

FACT = re.compile(r"[\\/](facts|archive)[\\/][^\\/]+\.md$")
_now = {}
_depth = 0
_fds = set()
_installed = False


def reset():
    _now.update(factReads=0, reads=0, bytesRead=0, filesWritten=0)


def snapshot():
    return dict(_now)


def _opened(path, write):
    if write:
        _now["filesWritten"] += 1
    else:
        _now["reads"] += 1
        if not isinstance(path, int) and FACT.search(os.fsdecode(path)):
            _now["factReads"] += 1


class _Reading:
    def __init__(self, f):
        self._f = f

    def __getattr__(self, name):
        return getattr(self._f, name)

    def __iter__(self):
        return iter(self._f)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def close(self):
        f = self._f
        if not f.closed:
            raw = getattr(f, "buffer", f)
            _now["bytesRead"] += getattr(raw, "raw", raw).tell()
        f.close()


def install():
    global _installed
    if _installed:
        return
    _installed = True
    reset()
    real_open, real_os_open, real_read, real_close = io.open, os.open, os.read, os.close

    def open_(file, mode="r", *args, **kwargs):
        global _depth
        _depth += 1
        try:
            f = real_open(file, mode, *args, **kwargs)
        finally:
            _depth -= 1
        # A descriptor handed in is not a new open (a pipe of a spawned process, or one os_open counted).
        if _depth or (isinstance(file, int) and file not in _fds):
            return f
        write = any(c in mode for c in "wax+")
        if not isinstance(file, int):
            _opened(file, write)
        return f if write else _Reading(f)

    def os_open(path, flags, *args, **kwargs):
        fd = real_os_open(path, flags, *args, **kwargs)
        if not _depth and not flags & getattr(os, "O_DIRECTORY", 0):
            write = bool(flags & (os.O_WRONLY | os.O_RDWR))
            _opened(path, write)
            if not write:
                _fds.add(fd)
        return fd

    def os_read(fd, n):
        data = real_read(fd, n)
        if not _depth and fd in _fds:
            _now["bytesRead"] += len(data)
        return data

    def os_close(fd):
        _fds.discard(fd)
        real_close(fd)

    builtins.open = io.open = open_
    os.open, os.read, os.close = os_open, os_read, os_close


if __name__ == "__main__":
    import runpy

    out, real = os.environ["BENCH_COUNT_FILE"], open
    install()
    atexit.register(lambda: real(out, "w").write(json.dumps(snapshot())))
    if sys.argv[1] != "-m":
        raise SystemExit("usage: counters.py -m module args")
    sys.argv = sys.argv[2:]
    runpy.run_module(sys.argv[0], run_name="__main__", alter_sys=True)

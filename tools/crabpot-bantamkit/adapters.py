# crabpot adapters: hand-written Python for the imports and Node globals crabpot does not compile.
# Every name here is declared in tools/crabpot-bantamkit/crabpot.toml with the reason it is faithful,
# and RULES.md (Adapters) records how each was measured. Nothing else may be imported this way.
import bisect as _bisect
import codecs as _codecs
import datetime as _datetime
import errno as _errno
import fnmatch as _fnmatch
import functools as _functools
import gzip as _gzip
import hashlib as _hashlib
import importlib as _importlib
import io as _io
import json as _json
import math as _math
import os as _os
import pathlib as _pathlib
import re as _re
import secrets as _secrets
import stat as _stat
import sys as _sys
import time as _time
import unicodedata as _unicodedata
import zlib as _zlib

from __RUNTIME__ import (
    _JS_UNDEFINED,
    _js_code_units,
    _js_lifted,
    _js_m_toLowerCase,
    _js_m_trim,
    _js_num,
    _js_object_entries,
    _js_py_round_float9,
    _js_str,
    _js_truthy,
    _js_typeof,
    _JsBigInt,
    _JsError,
    _JsMap,
    _JsObject,
    _JsRangeError,
    _JsTypeError,
)

# J90-P8F: the CPython 3.12 answers the Node port reproduces, on 3.13 and 3.14 too
# (`bantamkit/stdlib312.py` names each change). Looked up on first use, as the other bantamkit
# names here are. Inside the package it is always there. A module compiled OUTSIDE it (the host
# crate's tests, `--suite crabpot-codec`) loads the file from wherever `bantamkit` is on the path,
# without importing the package; with no bantamkit anywhere it gets `_LiveLibrary`, the
# interpreter's own answers, which is what every adapter asked before J90-P8F.
_STDLIB312 = None


class _LiveLibrary:
    """The standard library's own answers, under the names `stdlib312` gives its 3.12 pins."""

    path_exists = staticmethod(lambda path: _pathlib.Path(path).exists())
    path_is_dir = staticmethod(lambda path: _pathlib.Path(path).is_dir())
    path_is_file = staticmethod(lambda path: _pathlib.Path(path).is_file())
    path_resolve = staticmethod(lambda path, strict=False: _pathlib.Path(path).resolve(strict))
    path_suffix = staticmethod(lambda path: _pathlib.PurePath(path).suffix)
    win_is_absolute = staticmethod(lambda path: _pathlib.PureWindowsPath(path).is_absolute())
    json_loads = staticmethod(_json.loads)
    pin_datetime_error = staticmethod(lambda error: error)


def _stdlib312_by_path():
    """`bantamkit/stdlib312.py` from wherever `bantamkit` would be imported from, loaded as a module
    of its own: the package's `__init__` (and its dependencies) never runs. `None` if not found."""
    import importlib.machinery
    import importlib.util

    spec = importlib.machinery.PathFinder.find_spec("bantamkit")
    for directory in (spec.submodule_search_locations or []) if spec is not None else []:
        source = _os.path.join(directory, "stdlib312.py")
        if _os.path.isfile(source):
            found = importlib.util.spec_from_file_location("_bantamkit_stdlib312", source)
            module = importlib.util.module_from_spec(found)
            found.loader.exec_module(module)
            return module
    return None


def _stdlib312():
    global _STDLIB312
    if _STDLIB312 is None:
        try:
            from .. import stdlib312 as module
        except ImportError:
            module = _stdlib312_by_path() or _LiveLibrary
        _STDLIB312 = module
    return _STDLIB312


__all__ = [
    "skip_well_formed",
    "store_fact_text",
    "store_frontmatter",
    "DocBadZipFile",
    "DocXmlElement",
    "DocXmlEncodingError",
    "DocXmlParseError",
    "DocZipMemberUnreadable",
    "DocZipNameNotUtf8",
    "DocZipReader",
    "doc_a2b_uu",
    "doc_bytes_repr",
    "doc_crc32",
    "doc_decode_charset",
    "doc_decode_quoted_printable",
    "doc_decode_utf8",
    "doc_decode_uu",
    "doc_error_message",
    "doc_file_size",
    "doc_is_damaged_member",
    "doc_is_mime_header_unparsable",
    "doc_is_os_error",
    "doc_is_unreadable_optional",
    "doc_mime_leaves",
    "doc_count_bytes",
    "doc_norm_join",
    "doc_parse_xml",
    "doc_parsed_rows",
    "doc_posix_dirname",
    "doc_py_codec_module",
    "doc_py_int",
    "doc_py_normalize_encoding",
    "doc_py_split",
    "doc_py_splitlines",
    "doc_read_prefix",
    "doc_read_by_module",
    "doc_run_textutil",
    "doc_rels_member_of",
    "doc_stat_path",
    "doc_unescape",
    "doc_utf8_cut",
    "doc_utf8_length",
    "doc_utf8_prefix",
    "doc_utf8_scan",
    "UC_RECORD_KEY",
    "uc_parse_record_text",
    "uc_read_record_text",
    "uc_update_command",
    "BigIntStats",
    "CountsView",
    "Date",
    "Dirent",
    "Hash",
    "PyOSError",
    "PyUnicodeDecodeError",
    "Stats",
    "TextDecoder",
    "append_file_sync",
    "as_py_os_error",
    "bantamkit_dir_for",
    "buffer_alloc",
    "buffer_byte_length",
    "buffer_concat",
    "buffer_from",
    "close_sync",
    "coldFs",
    "cold_error_text",
    "dump_js_value",
    "dump_json",
    "encode_basestring_ascii",
    "cmp_codepoint",
    "create_hash",
    "directory_entries",
    "ensure_bantamkit_gitignore",
    "exists_sync",
    "fstat_sync",
    "gunzip_sync",
    "gzip_sync",
    "hash_hex",
    "hash_hex_int",
    "homedir",
    "link_sync",
    "lstat_sync",
    "matches_md",
    "node_realpath",
    "mkdir_sync",
    "open_in_place",
    "open_regular",
    "open_sync",
    "os_error_class_name",
    "parse_json",
    "path_basename",
    "path_bytes",
    "path_dirname",
    "path_join",
    "performance_now",
    "process_env",
    "process_env_all",
    "process_pid",
    "py_decode_utf8",
    "py_exists",
    "py_float_repr",
    "py_is_dir",
    "py_join",
    "py_lexists",
    "py_log",
    "py_log1p",
    "py_mkdir_parents",
    "py_mtime_date",
    "py_name",
    "py_nfkc_lower",
    "py_os_error_strerror",
    "py_os_error_text",
    "py_parent",
    "py_parents",
    "py_path_sha256",
    "py_pow",
    "py_read_text",
    "py_realpath",
    "py_replace",
    "py_repr",
    "py_round_float9",
    "py_scandir_names",
    "py_scandir_probe",
    "py_search_word",
    "py_strip",
    "py_strip_chars",
    "py_rstrip_chars",
    "py_suffix",
    "py_unlink",
    "py_wordchar",
    "py_write_text",
    "random_bytes",
    "read_file_bytes",
    "read_file_sync",
    "read_regular",
    "read_regular_text",
    "read_small",
    "read_transcript",
    "read_sync",
    "readdir_sync",
    "rename_sync",
    "rm_sync",
    "rmdir_sync",
    "spawn_retention_child",
    "hook_message",
    "process_cwd",
    "unlink_sync",
    "utimes_sync",
    "path_relative",
    "PATH_SEP",
    "sorted_path_names",
    "sorted_path_parts",
    "stat_sync",
    "write_file_sync",
    "write_sync",
    "py_cwd",
    "py_expanduser",
    "py_is_absolute",
    "py_is_file",
    "py_resolve",
    "py_stat_is_dir",
    "format_fixed3",
    "py_int_digits",
    "py_sub_spaces",
    "packaged_assets_dir",
    "path_resolve",
    "repo_assets_dir",
    "py_home",
    "py_lower",
    "py_starts_with_space",
    "realpath_sync",
    "realpath_sync_native",
    "cr_add",
    "cr_bool",
    "cr_eq",
    "cr_get",
    "cr_hashable",
    "cr_int",
    "cr_item",
    "cr_iter",
    "cr_json_dumps",
    "cr_len",
    "cr_str",
    "cr_str_join",
    "cr_sub",
    "cr_unpack3",
]


def py_float_repr(x):
    """`pyFloatRepr` (runtime-ts/src/memory/pyfs.ts): CPython's `repr(float)`, which it ports."""
    return repr(float(_js_num(x)))


def py_strip(s):
    """`pyStrip` (runtime-ts/src/pysem.ts): CPython's `str.strip()` with no argument, which it
    ports."""
    return s.strip()


def py_strip_chars(s, chars, *_):
    """`pyStripChars` (pysem.ts): CPython's `str.strip(chars)`."""
    return s.strip(chars)


def py_rstrip_chars(s, chars, *_):
    """`pyRstripChars` (pysem.ts): CPython's `str.rstrip(chars)`."""
    return s.rstrip(chars)


class TextDecoder(_JsObject):
    """`new TextDecoder('utf-8', {fatal?, ignoreBOM?})`: WHATWG UTF-8 decode. Invalid bytes become
    one U+FFFD per maximal subpart (Python's 'replace' handler does the same); with `fatal: true`
    they are refused instead, as the TypeError Node throws (code
    `ERR_ENCODING_INVALID_ENCODED_DATA`), exactly where CPython's strict decoder refuses (J88-2
    measured the two acceptance sets equal). A
    leading BOM is dropped unless `ignoreBOM: true` keeps it. Nothing else is touched: no newline
    translation."""

    _js_name = "TextDecoder"
    _js_own = frozenset({"decode"})
    _js_own_methods = frozenset({"decode"})

    def __init__(self, label="utf-8", options=_JS_UNDEFINED, *_):
        if str(label).strip().lower() not in ("utf-8", "utf8", "unicode-1-1-utf-8"):
            raise TypeError("crabpot: a TextDecoder for anything but UTF-8 is outside the subset")
        fatal = ignore_bom = False
        if options is not _JS_UNDEFINED and options is not None:
            if not isinstance(options, dict) or set(options) - {"fatal", "ignoreBOM"}:
                raise TypeError(
                    "crabpot: TextDecoder options other than fatal/ignoreBOM are outside the subset"
                )
            fatal = _js_truthy(options.get("fatal", _JS_UNDEFINED))
            ignore_bom = _js_truthy(options.get("ignoreBOM", _JS_UNDEFINED))
        object.__setattr__(self, "_js_fatal", fatal)
        object.__setattr__(self, "_js_ignore_bom", ignore_bom)

    def decode(self, data=_JS_UNDEFINED, *_):
        if data is _JS_UNDEFINED:
            return ""
        if self._js_fatal:
            try:
                text = bytes(data).decode("utf-8")
            except UnicodeDecodeError:
                error = _JsTypeError("The encoded data was not valid for encoding utf-8")
                error.code = "ERR_ENCODING_INVALID_ENCODED_DATA"
                raise error from None
        else:
            text = bytes(data).decode("utf-8", "replace")
        if self._js_ignore_bom:
            return text
        return text[1:] if text.startswith("\ufeff") else text


class Date(_JsObject):
    """`new Date()` with no argument: the local calendar fields of the current instant, and its
    ISO text. Kept beside the runtime's own `Date`, which reads local time only with `TZ` set."""

    _js_name = "Date"
    _js_own = frozenset({"getFullYear", "getMonth", "getDate", "toISOString"})
    _js_own_methods = frozenset({"getFullYear", "getMonth", "getDate", "toISOString"})

    def __init__(self, *args):
        if args:
            raise TypeError("crabpot: new Date(...) with an argument is outside the subset")
        object.__setattr__(self, "_js_now", _datetime.datetime.now())

    def getFullYear(self):
        return self._js_now.year

    def getMonth(self):
        return self._js_now.month - 1

    def getDate(self):
        return self._js_now.day

    def toISOString(self):
        utc = self._js_now.astimezone(_datetime.UTC)
        return f"{utc:%Y-%m-%dT%H:%M:%S}.{utc.microsecond // 1000:03d}Z"


# ---------------------------------------------------------------- J87-3 (#316 G1): pricing


def py_repr(s):
    """`pyRepr` (runtime-ts/src/pysem.ts): CPython's `repr(str)`, which it ports."""
    if not isinstance(s, str):
        raise TypeError("crabpot: pyRepr of anything but a string is outside the subset")
    return repr(s) if _UCD_15 else _ucd15_repr(repr(s))


def cmp_codepoint(a, b, *_):
    """`cmpCodepoint` (runtime-ts/src/pysem.ts): the order of CPython's `sorted()` on two strings,
    by code point; the same value the TypeScript returns (-1, 1, or the length difference)."""
    if not (isinstance(a, str) and isinstance(b, str)):
        raise TypeError("crabpot: cmpCodepoint of anything but two strings is outside the subset")
    for x, y in zip(a, b, strict=False):
        if x != y:
            return -1 if x < y else 1
    return len(a) - len(b)


# J89-5: `_js_m_sort` sorts a list of strings by this comparator with Python's own `str` order,
# which is code-point order (the fast path is pinned against this function by `g3_store.rs`).
cmp_codepoint._js_codepoint_order = True


def process_env(name):
    """`process.env[name]`: the process environment, `undefined` when unset. Each runtime reads its
    own process's environment; the hand-written module read `os.environ`."""
    if not isinstance(name, str):
        raise TypeError("crabpot: process.env read by anything but a string is outside the subset")
    return _os.environ.get(name, _JS_UNDEFINED)


def packaged_assets_dir(*_):
    """`packagedAssetsDir` (runtime-ts/src/assetsseams.ts, J103-D3): the pack the installed Python
    package carries, `<bantamkit>/assets`, as the hand-written `assets_root()` spelled it
    (`Path(__file__).parent / "assets"` from `bantamkit/assets.py`). FORCED: each registry installs
    its own package. This module is `bantamkit/_generated/_crabpot_adapters.py`."""
    return str(_pathlib.Path(__file__).parent.parent / "assets")


def repo_assets_dir(*_):
    """`repoAssetsDir` (runtime-ts/src/assetsseams.ts, J103-D3): the repository's pack in a
    development checkout, `<repo>/assets`, as the hand-written `assets_root()` spelled it
    (`path_resolve(Path(__file__)).parents[3] / "assets"` from `<repo>/runtime-py/src/bantamkit/
    assets.py`, resolved through symlinks). FORCED: each registry installs its own package."""
    here = _pathlib.Path(__file__).parent.parent / "assets.py"
    return str(_stdlib312().path_resolve(here).parents[3] / "assets")


def exists_sync(path, *_):
    """`fs.existsSync(path)`: true when the path can be stat'ed (symlinks followed), false on any
    error, never a raise; a non-string argument (null, a number) is false, as Node answers it."""
    if path is None or path is _JS_UNDEFINED or isinstance(path, (bool, int, float)):
        return False
    if isinstance(path, str) and "\0" in path:
        # J88-2: Node validates the path inside its try and answers false for a NUL.
        return False
    return _os.path.exists(_node_path(path, "fs.existsSync"))


def read_file_sync(path, encoding=_JS_UNDEFINED, *_):
    """`fs.readFileSync(path, 'utf8')` (J88-2: or no encoding, the bytes): the file's bytes decoded
    as Node decodes UTF-8, one U+FFFD
    per maximal invalid subpart and a BOM kept. A failure is the `OSError` CPython's `open()` raises
    for the same path (class, errno, strerror, filename), which a generated `catch` sees as Node's
    fs Error and which reaches a Python caller unchanged otherwise."""
    if encoding is _JS_UNDEFINED:
        # J88-2: no encoding is the file's bytes, a Buffer.
        return read_file_bytes(path)
    if encoding not in ("utf8", "utf-8"):
        raise TypeError("crabpot: fs.readFileSync with an encoding but 'utf8' is outside the subset")
    # J95-F (F1, S2 ruled as Node): a NUL is the TypeError Node throws (`ERR_INVALID_ARG_VALUE`,
    # before any system call), which a generated `catch` takes as Node's; no `os` call is made.
    # J95-X (F1): a lone surrogate is the name the OS receives from Node (`_node_path`: U+FFFD where
    # Python cannot encode it), as every other fs adapter answers, not a crabpot refusal.
    with open(_node_path(path, "fs.readFileSync"), "rb") as handle:
        data = handle.read()
    return data.decode("utf-8", "replace")


_NO_WAIT = getattr(_os, "O_NONBLOCK", 0) | getattr(_os, "O_NOCTTY", 0)
# What an open answers for a socket, and for a device that is not there.
_NO_FILE = (_errno.ENXIO, _errno.EOPNOTSUPP, _errno.ENOTSUP)


def _regular_opener(path, flags, most=float("inf")):
    """An `open` opener that takes regular files only (regularfile.ts): opened without waiting, looked
    at through the descriptor. A folder is left to `open`, which refuses it with its own error. A file
    of more than `most` bytes is not read."""
    try:
        fd = _os.open(path, flags | _NO_WAIT)
    except OSError as error:
        if error.errno in _NO_FILE:
            raise OSError(_errno.EINVAL, "Not a regular file", path) from None
        raise
    st = _os.fstat(fd)
    known = _stat.S_ISREG(st.st_mode) or _stat.S_ISDIR(st.st_mode)
    if known and st.st_size <= most:
        return fd
    _os.close(fd)
    if known:
        raise OSError(_errno.EFBIG, "File too large", path)
    raise OSError(_errno.EINVAL, "Not a regular file", path)


def _up_to(most):
    """`_regular_opener` for a file of at most `most` bytes."""
    if most is None:
        return _regular_opener
    return lambda path, flags: _regular_opener(path, flags, most)


def read_regular(path, most=None, *_):
    """`readRegular` (regularfile.ts): every byte of a regular file of at most `most`."""
    with open(_node_path(path, "fs.openSync"), "rb", opener=_up_to(most)) as handle:
        return handle.read()


def read_small(path, *_):
    """`readSmall` (regularfile.ts)."""
    return read_regular(path, 64_000_000)


def read_transcript(path, *_):
    """`readTranscript` (regularfile.ts)."""
    return read_regular(path, 512_000_000)


def read_regular_text(path, most=None, *_):
    """`readRegularText` (regularfile.ts): `py_read_text` of a regular file of at most `most` bytes."""
    try:
        path = _store_path(path, "pyReadText")
        with open(path, encoding="utf-8", opener=_up_to(most)) as handle:
            return handle.read()
    except UnicodeDecodeError as error:
        wrapped = PyUnicodeDecodeError(str(error))
        wrapped.python_error = error
        raise wrapped from None


def open_regular(path, *_):
    """`openRegular` (regularfile.ts): the descriptor, for the caller to close."""
    path = _node_path(path, "fs.openSync")
    return _regular_opener(path, _os.O_RDONLY | _BINARY | getattr(_os, "O_CLOEXEC", 0))


def _normalize_string(path, allow_above_root, separator, is_separator):
    """Node's `normalizeString` (lib/path.js), statement for statement."""
    res = ""
    last_segment_length = 0
    last_slash = -1
    dots = 0
    code = ""
    i = 0
    while i <= len(path):
        if i < len(path):
            code = path[i]
        elif is_separator(code):
            break
        else:
            code = "/"
        if is_separator(code):
            if last_slash == i - 1 or dots == 1:
                pass
            elif dots == 2:
                if len(res) < 2 or last_segment_length != 2 or res[-1] != "." or res[-2] != ".":
                    if len(res) > 2:
                        last_slash_index = res.rfind(separator)
                        if last_slash_index == -1:
                            res = ""
                            last_segment_length = 0
                        else:
                            res = res[:last_slash_index]
                            last_segment_length = len(res) - 1 - res.rfind(separator)
                        last_slash = i
                        dots = 0
                        i += 1
                        continue
                    elif len(res) != 0:
                        res = ""
                        last_segment_length = 0
                        last_slash = i
                        dots = 0
                        i += 1
                        continue
                if allow_above_root:
                    res += separator + ".." if len(res) > 0 else ".."
                    last_segment_length = 2
            else:
                if len(res) > 0:
                    res += separator + path[last_slash + 1 : i]
                else:
                    res = path[last_slash + 1 : i]
                last_segment_length = i - last_slash - 1
            last_slash = i
            dots = 0
        elif code == "." and dots != -1:
            dots += 1
        else:
            dots = -1
        i += 1
    return res


def _posix_normalized(path, allow_above_root):
    """`normalizeString(path, allowAboveRoot, '/', isPosixPathSeparator)`. J90-P: a path with no
    `.` or `..` segment is its non-empty segments joined by one `/` (`normalizeString` skips an
    empty segment and keeps every other one as it is; only `.` and `..` do anything else), in C;
    any other path through the port."""
    segments = path.split("/")
    if "." not in segments and ".." not in segments:
        return "/".join(filter(None, segments))
    return _normalize_string(path, allow_above_root, "/", lambda c: c == "/")


def _posix_join(parts):
    """`path.posix.join` (lib/path.js): the non-empty parts joined by `/`, then normalised."""
    joined = "/".join(part for part in parts if part)
    if not joined:
        return "."
    absolute = joined[0] == "/"
    trailing = joined[-1] == "/"
    joined = _posix_normalized(joined, not absolute)
    if not joined:
        return "/" if absolute else ("./" if trailing else ".")
    if trailing:
        joined += "/"
    return "/" + joined if absolute else joined


_WIN32_RESERVED = frozenset(
    ["CON", "PRN", "AUX", "NUL"]
    + [f"{kind}{n}" for kind in ("COM", "LPT") for n in "0123456789\u00b9\u00b2\u00b3"]
)


def _win32_separator(c):
    return c in ("/", "\\")


def _win32_join(parts):
    """`path.win32.join` (lib/path.js) on the paths its reserved-device-name and colon rules leave
    alone: a colon only as a drive's (`C:`), and no path whose last character dropped leaves a
    reserved device name (`normalize` tests that slice). Anything else is outside the subset."""
    parts = [part for part in parts if part]
    if not parts:
        return "."
    first = parts[0]
    joined = "\\".join(parts)
    colons = [i for i, c in enumerate(joined) if c == ":"]
    if colons and (colons != [1] or not joined[0].isascii() or not joined[0].isalpha()):
        raise TypeError(
            "crabpot: path.join on win32 of a path with a colon past a drive is outside the subset"
        )
    needs_replace = True
    slash_count = 0
    if _win32_separator(first[0]):
        slash_count += 1
        if len(first) > 1 and _win32_separator(first[1]):
            slash_count += 1
            if len(first) > 2:
                if _win32_separator(first[2]):
                    slash_count += 1
                else:
                    needs_replace = False
    if needs_replace:
        while slash_count < len(joined) and _win32_separator(joined[slash_count]):
            slash_count += 1
        if slash_count >= 2:
            joined = "\\" + joined[slash_count:]
    if not colons and joined[:-1].upper() in _WIN32_RESERVED:
        raise TypeError("crabpot: path.join on win32 of a reserved device name is outside the subset")
    return _win32_normalize(joined)


def _win32_normalize(path):
    """`path.win32.normalize` (lib/path.js) on the domain `_win32_join` admits."""
    length = len(path)
    if length == 1:
        return "\\" if path == "/" else path
    root_end = 0
    device = None
    absolute = False
    code = path[0]
    if _win32_separator(code):
        absolute = True
        if _win32_separator(path[1]):
            j = 2
            last = j
            while j < length and not _win32_separator(path[j]):
                j += 1
            if j < length and j != last:
                first = path[last:j]
                last = j
                while j < length and _win32_separator(path[j]):
                    j += 1
                if j < length and j != last:
                    last = j
                    while j < length and not _win32_separator(path[j]):
                        j += 1
                    if j == length or j != last:
                        if first in (".", "?"):
                            raise TypeError(
                                "crabpot: path.join on win32 of a device root is outside the subset"
                            )
                        if j == length:
                            return "\\\\" + first + "\\" + path[last:] + "\\"
                        device = "\\\\" + first + "\\" + path[last:j]
                        root_end = j
        else:
            root_end = 1
    elif path.find(":") == 1:
        device = path[:2]
        root_end = 2
        if length > 2 and _win32_separator(path[2]):
            absolute = True
            root_end = 3
    tail = (
        _normalize_string(path[root_end:], not absolute, "\\", _win32_separator)
        if root_end < length
        else ""
    )
    if not tail and not absolute:
        tail = "."
    if tail and _win32_separator(path[-1]):
        tail += "\\"
    if device is None:
        return "\\" + tail if absolute else tail
    return device + "\\" + tail if absolute else device + tail


def path_join(*parts):
    """`path.join(...parts)` (Node's `lib/path.js`, ported statement for statement): `path.posix`
    on POSIX, `path.win32` on Windows (where it raises outside the colon and device-name subset)."""
    for part in parts:
        if not isinstance(part, str):
            if part is _JS_UNDEFINED or part is None:
                # J90-3: Node's `validateString` refusal, a TypeError a compiled `catch` sees
                # (`retention.ts` joins a cold-index doc's `file`, which may be missing).
                error = _JsTypeError(
                    'The "path" argument must be of type string. Received '
                    + ("undefined" if part is _JS_UNDEFINED else "null")
                )
                error.code = "ERR_INVALID_ARG_TYPE"
                raise error
            raise TypeError("crabpot: path.join of anything but strings is outside the subset")
    if _os.name == "nt":
        return _win32_join(list(parts))
    return _posix_join(list(parts))


# ---------------------------------------------------------------- J88-2 (#316 G2): event log,
# token ledger, log segment


def _os_char(c):
    """One code point of a path as the OS receives it: kept when Python's own `os` functions can
    encode it (`os.fsencode`), else the U+FFFD Node's UTF-8 encoding writes for it. Windows has
    no surrogateescape names (its `fsencode` passes every lone surrogate through), so there every
    lone surrogate is Node's U+FFFD, and the lone-surrogate beds agree on NTFS too."""
    if _os.name == "nt" and 0xD800 <= ord(c) <= 0xDFFF:
        return "�"
    try:
        _os.fsencode(c)
    except UnicodeEncodeError:
        return "\ufffd"
    return c


def _node_path(path, what, arg="path"):
    """A path as the OS receives it: a string, handed over the way Python's own `os` functions
    encode it, so a POSIX surrogateescape path (U+DC80..U+DCFF standing for the undecodable bytes
    of a real name, as `os.getcwd` / `os.listdir` return it) is that real name, as on main and in
    the hand-written store and lock (J88-RF F4b: target-specific I/O, docs/porting.md). A lone
    surrogate Python cannot encode at all is the U+FFFD that Node's UTF-8 encoding of the string
    writes. A NUL is the TypeError Node throws (code `ERR_INVALID_ARG_VALUE`), with Node's
    sentence (J94-4: `getValidatedPath`'s, naming the argument `arg` and the inspected path)."""
    if not isinstance(path, str):
        raise TypeError(f"crabpot: {what} of anything but a string path is outside the subset")
    if "\0" in path:
        error = _JsTypeError(
            f"The argument '{arg}' must be a string, Uint8Array, or URL without null bytes."
            " Received " + _js_received(path)
        )
        error.code = "ERR_INVALID_ARG_VALUE"
        raise error
    return _os_text(path)


class Stats(_JsObject):
    """`fs.Stats` from `statSync`/`lstatSync`/`fstatSync`: `size`, `mtimeMs` (libuv's seconds and
    nanoseconds as Node combines them, `sec * 1e3 + nsec / 1e6`), `ino` (J90-P4: libuv's `st_ino`
    as a double, which the hot index's held-head check reads), and the type tests. On Windows a
    junction is a symbolic link to `lstat`, as libuv reports one: `lstat_sync` builds `_NtStats`
    there (J95-J), whose `isDirectory()` is then false too."""

    _js_name = "Stats"
    _js_own = frozenset({"size", "mtimeMs", "ino", "isDirectory", "isFile", "isSymbolicLink"})
    _js_own_methods = frozenset({"isDirectory", "isFile", "isSymbolicLink"})

    def __init__(self, st, *_):
        ns = st.st_mtime_ns
        # J90-P4: the fields set at once (the instance is not frozen yet, so `__setattr__`'s test
        # has nothing to refuse).
        self.__dict__.update(
            _js_st=st,
            size=st.st_size,
            mtimeMs=(ns // 1_000_000_000) * 1e3 + (ns % 1_000_000_000) / 1e6,
            ino=_js_num(st.st_ino),
        )

    def isDirectory(self, *_):
        return _stat.S_ISDIR(self._js_st.st_mode)

    def isFile(self, *_):
        return _stat.S_ISREG(self._js_st.st_mode)

    def isSymbolicLink(self, *_):
        st = self._js_st
        if _stat.S_ISLNK(st.st_mode):
            return True
        tag = getattr(st, "st_reparse_tag", 0)
        return tag in (
            getattr(_stat, "IO_REPARSE_TAG_SYMLINK", -1),
            getattr(_stat, "IO_REPARSE_TAG_MOUNT_POINT", -1),
        )


class BigIntStats(Stats):
    """`fs.Stats` from `statSync(path, {bigint: true})` (J89-4a): `size`, `mtimeMs` and `mtimeNs`
    as BigInts (`mtimeNs` is libuv's `sec * 1e9 + nsec` exactly, which `st_mtime_ns` is;
    `mtimeMs` that floored to milliseconds; J90-P4: `ino`, `st_ino` exactly), and the same type
    tests."""

    _js_name = "BigIntStats"
    _js_own = frozenset(
        {"size", "mtimeMs", "mtimeNs", "dev", "ino", "isDirectory", "isFile", "isSymbolicLink"}
    )

    def __init__(self, st, *_):
        # J90-P7B: the fields stored one by one (no keyword dict built per stat).
        ns = st.st_mtime_ns
        fields = self.__dict__
        fields["_js_st"] = st
        fields["size"] = _JsBigInt(st.st_size)
        fields["mtimeNs"] = _JsBigInt(ns)
        fields["mtimeMs"] = _JsBigInt(ns // 1_000_000)
        fields["dev"] = _JsBigInt(st.st_dev)
        fields["ino"] = _JsBigInt(st.st_ino)


class _NtStats(Stats):
    """`Stats` of a Windows `lstatSync` that libuv reports as a link (J95-J; J95-F, W2: only a
    reparse point `fs__readlink_handle` reads, see `_nt_readlink`; its size is the target's WTF-8
    length, `stat_info.EndOfFile.QuadPart = target_length`). libuv
    reports a symlink or a directory junction to `lstat` as `S_IFLNK` (src/win/fs.c,
    `fs__stat_assign_statbuf`), so Node's `isDirectory()` / `isFile()` are false and
    `isSymbolicLink()` true; CPython's `os.lstat` sets `S_IFLNK` only for
    `IO_REPARSE_TAG_SYMLINK` and reports a junction as `S_IFDIR`. Here every name-surrogate
    reparse point (`_nt_link`, J94-OF's test: a symlink, a junction) is a link and neither a
    directory nor a file. Only `lstat_sync` builds it, and only on Windows, so the POSIX `Stats`
    is unchanged and `statSync` (which follows the link to its target) keeps `Stats`. Unmeasured
    on Windows until CI runs the nt-only test."""

    def isDirectory(self, *_):
        return False

    def isFile(self, *_):
        return False

    def isSymbolicLink(self, *_):
        return True


class _NtBigIntStats(BigIntStats):
    """`BigIntStats` of a Windows `lstatSync(path, {bigint: true})`: `_NtStats`' type tests."""

    isDirectory = _NtStats.isDirectory
    isFile = _NtStats.isFile
    isSymbolicLink = _NtStats.isSymbolicLink


def stat_sync(path, *rest):
    """`fs.statSync(path)`: `os.stat` (symlinks followed); a failure is CPython's OSError. J89-4a:
    `{bigint: true}` (or `false`) as the one option, the BigInt fields (`BigIntStats`)."""
    bigint = False
    if rest:
        options = rest[0]
        # J90-P7B: "exactly the key `bigint`" without a set built per call.
        only = len(rest) == 1 and isinstance(options, dict) and len(options) == 1
        if not (only and "bigint" in options):
            raise TypeError("crabpot: fs.statSync options other than bigint are outside the subset")
        bigint = _js_truthy(options["bigint"])
    st = _os.stat(_node_path(path, "fs.statSync"))
    return BigIntStats(st) if bigint else Stats(st)


def lstat_sync(path, *rest):
    """`fs.lstatSync(path)`: `os.lstat`; a failure is CPython's OSError. J90-3: `{bigint: true}`
    (or `false`) as the one option, the BigInt fields (`BigIntStats`), as `statSync` takes it.
    J95-J: on Windows the type tests answer a junction as a link (`_NtStats`)."""
    bigint = False
    if rest:
        options = rest[0]
        # J90-P7B: "exactly the key `bigint`" without a set built per call.
        only = len(rest) == 1 and isinstance(options, dict) and len(options) == 1
        if not (only and "bigint" in options):
            raise TypeError("crabpot: fs.lstatSync options other than bigint are outside the subset")
        bigint = _js_truthy(options["bigint"])
    p = _node_path(path, "fs.lstatSync")
    st = _os.lstat(p)
    if _os.name == "nt" and getattr(st, "st_file_attributes", 0) & _FILE_ATTRIBUTE_REPARSE_POINT:
        # J95-F (W2, owner ruling 2026-12-05: libuv exactly). libuv 1.52.1 src/win/fs.c
        # `fs__stat_handle`: "If reading the link fails, the reparse point is not a symlink and
        # needs to be treated as a regular file" (`if (fs__readlink_handle(handle, NULL,
        # &target_length) != 0) return -1;`), and `fs__stat_impl` then "opened a reparse point but
        # it was not a symlink. Try again." (`fs__stat_impl(req, 0)`: a stat that follows it).
        point = _nt_reparse_point(p)
        target = None if point is None else _nt_readlink_data(*point)
        if target is None:
            st = _os.stat(p)
            return BigIntStats(st) if bigint else Stats(st)
        link = _NtBigIntStats(st) if bigint else _NtStats(st)
        # libuv's `target_length`: the WTF-8 bytes of a wide target, and for a WSL symlink the
        # target bytes themselves (J95-X: an invalid byte is one byte there, not U+FFFD's three).
        if point[0] == _IO_REPARSE_TAG_LX_SYMLINK:
            size = len(bytes(point[1]))
        else:
            size = len(target.encode("utf-8", "surrogatepass"))
        link.__dict__["size"] = _JsBigInt(size) if bigint else size
        return link
    return BigIntStats(st) if bigint else Stats(st)


def stat_stamp(path, *_):
    """`statStamp` (runtime-ts/src/storage/statstamp.ts, J90-PF): `${mtimeNs}:${size}:${ino}` of
    `statSync(path, {bigint: true})`, the decimals of the three integers `BigIntStats` holds, from
    the same `os.stat` without building it. The path and the failure are `stat_sync`'s."""
    st = _os.stat(_node_path(path, "fs.statSync"))
    return f"{st.st_mtime_ns}:{st.st_size}:{st.st_ino}"


def lstat_stamp(path, *_):
    """`statstamp.ts` `lstatStamp`: device, inode, size, mtime and ctime (ns) of a regular file as
    one string; `None` for anything else and for any failure, as the port's `catch` answers."""
    try:
        st = _os.lstat(_node_path(path, "fs.lstatSync"))
    except (OSError, ValueError, _JsTypeError):
        return None
    if not _stat.S_ISREG(st.st_mode):
        return None
    return f"{st.st_dev}:{st.st_ino}:{st.st_size}:{st.st_mtime_ns}:{st.st_ctime_ns}"


def dir_stamp(path, *_):
    """`dirStamp` (runtime-ts/src/storage/statstamp.ts): `[dev:ino:mtimeNs:ctimeNs, settled]` of
    what `path` names, links followed; `None` for any failure. `settled`: both times are more than
    2 s before now."""
    try:
        st = _os.stat(_node_path(path, "fs.statSync"))
    except (OSError, ValueError, _JsTypeError):
        return None
    before = (_time.time_ns() // 1_000_000 - 2000) * 1_000_000
    stamp = f"{st.st_dev}:{st.st_ino}:{st.st_mtime_ns}:{st.st_ctime_ns}"
    return [stamp, st.st_mtime_ns < before and st.st_ctime_ns < before]


def stat_mtime_ns(path, *_):
    """`statMtimeNs` (runtime-ts/src/storage/statstamp.ts, J90-PF): `statSync(path, {bigint:
    true}).mtimeNs.toString()`, the decimal of `st_mtime_ns`. The path and the failure are
    `stat_sync`'s."""
    return str(_os.stat(_node_path(path, "fs.statSync")).st_mtime_ns)


def stat_file(path, *_):
    """`statFile` (runtime-ts/src/storage/statstamp.ts, J90-PF): `[mtimeNs.toString(),
    Number(size), isFile()]` of `statSync(path, {bigint: true})`: the decimal of `st_mtime_ns`, the
    size as the number `Number` makes of its BigInt (`_js_num`: an int up to 2^53, else the nearest
    double) and `BigIntStats.isFile`'s answer. The path and the failure are `stat_sync`'s."""
    st = _os.stat(_node_path(path, "fs.statSync"))
    return [str(st.st_mtime_ns), _js_num(st.st_size), _stat.S_ISREG(st.st_mode)]


def fstat_sync(fd, *rest):
    """`fs.fstatSync(fd)`: `os.fstat`."""
    if rest or isinstance(fd, bool) or not isinstance(fd, int):
        raise TypeError("crabpot: fs.fstatSync of anything but a descriptor is outside the subset")
    return Stats(_os.fstat(fd))


def readdir_sync(path, *rest):
    """`fs.readdirSync(path)`: the entry names in the order the directory gives them (`.` and `..`
    left out), each decoded from its bytes as Node decodes them (UTF-8, one U+FFFD per invalid
    subpart); on Windows the UTF-16 names with any lone surrogate as U+FFFD. J94-5: `{withFileTypes:
    true}` as the one option, a `Dirent` per entry (`_readdir_dirents`)."""
    if rest:
        options = rest[0]
        if not (
            len(rest) == 1
            and isinstance(options, dict)
            and len(options) == 1
            and options.get("withFileTypes") is True
        ):
            raise TypeError(
                "crabpot: fs.readdirSync options other than withFileTypes are outside the subset"
            )
        return _readdir_dirents(_node_path(path, "fs.readdirSync"))
    path = _node_path(path, "fs.readdirSync")
    # J90-P4: a listing of ASCII names only is the same list whichever way it is decoded (an
    # ASCII byte is itself under UTF-8 with "replace" and under the filesystem encoding), so it is
    # returned as `os.listdir` gives it; any other is listed again and decoded below.
    names = _os.listdir(path)
    if "".join(names).isascii():
        return names
    if _os.name == "nt":
        # A NAME comes back as Node reports it: every lone surrogate U+FFFD (only a path handed
        # IN keeps what Python's `os` can encode, J88-RF F4b).
        return [
            "".join("\ufffd" if 0xD800 <= ord(c) <= 0xDFFF else c for c in name)
            for name in _os.listdir(path)
        ]
    return [name.decode("utf-8", "replace") for name in _os.listdir(_os.fsencode(path))]


def mkdir_sync(path, options=_JS_UNDEFINED, *_):
    """`fs.mkdirSync(path, {recursive: true})`: every missing directory made (mode 0o777 under the
    umask), an existing directory accepted; an existing file is EEXIST, a file on the way ENOTDIR,
    as `os.makedirs(exist_ok=True)` raises them. J94-4: `fs.mkdirSync(path)` with no options is
    mkdir(2) of that one directory, mode 0o777 under the umask (`os.mkdir`), an existing entry
    EEXIST and a missing parent ENOENT, as libuv's. Any other options are outside the subset."""
    if options is _JS_UNDEFINED:
        _os.mkdir(_node_path(path, "fs.mkdirSync"), 0o777)
        return _JS_UNDEFINED
    recursive = isinstance(options, dict) and set(options) == {"recursive"}
    if not (recursive and options["recursive"] is True):
        raise TypeError("crabpot: fs.mkdirSync without {recursive: true} is outside the subset")
    _os.makedirs(_node_path(path, "fs.mkdirSync"), exist_ok=True)
    return _JS_UNDEFINED


# renameretry.ts: seconds before each further try of a rename Windows refuses while the target is open.
_RENAME_WAITS = (0.005, 0.01, 0.02, 0.04, 0.075, 0.125, 0.2, 0.25, 0.275)
_RENAME_BUSY = (_errno.EPERM, _errno.EACCES, _errno.EBUSY)


def _replace(old, new):
    """`os.replace`; on Windows tried again for about a second in all while another process has the
    target open, and then the refusal itself. Elsewhere the one call."""
    if _os.name == "nt":
        for wait in _RENAME_WAITS:
            try:
                return _os.replace(old, new)
            except OSError as error:
                if error.errno not in _RENAME_BUSY:
                    raise
            _time.sleep(wait)
    return _os.replace(old, new)


def rename_sync(old, new, *_):
    """`fs.renameSync(old, new)`: rename(2), replacing `new` (`os.replace`, which is MoveFileEx's
    replace on Windows, as libuv's rename is), through `_replace`."""
    _replace(
        _node_path(old, "fs.renameSync", "oldPath"), _node_path(new, "fs.renameSync", "newPath")
    )
    return _JS_UNDEFINED


# winnt.h's `IsReparseTagNameSurrogate` bit: the reparse point names another path (a symlink,
# a directory junction). Spelled here: `stat.IO_REPARSE_TAG_*` exist on Windows builds only.
_IO_REPARSE_TAG_NAME_SURROGATE = 0x20000000


def _nt_link(st):
    """True when a Windows `os.lstat` result is a link `_remove_all` must never enter: `S_IFLNK`
    (a symlink), or a reparse point whose tag is a name surrogate (a junction,
    `IO_REPARSE_TAG_MOUNT_POINT`, which `lstat` reports as `S_IFDIR`). The test of CPython's
    `shutil._rmtree_islink` on Windows, widened from the mount-point tag to every name
    surrogate; `os.lstat` follows every other kind of reparse point, so none reaches here."""
    if _stat.S_ISLNK(st.st_mode):
        return True
    attributes = getattr(st, "st_file_attributes", 0)
    tag = getattr(st, "st_reparse_tag", 0)
    return bool(attributes & _stat.FILE_ATTRIBUTE_REPARSE_POINT) and bool(
        tag & _IO_REPARSE_TAG_NAME_SURROGATE
    )


_FILE_ATTRIBUTE_DEVICE = 0x40
_FILE_ATTRIBUTE_DIRECTORY = 0x10
_FILE_ATTRIBUTE_REPARSE_POINT = 0x400
_IO_REPARSE_TAG_SYMLINK = 0xA000000C
_IO_REPARSE_TAG_MOUNT_POINT = 0xA0000003
_IO_REPARSE_TAG_APPEXECLINK = 0x8000001B
_IO_REPARSE_TAG_LX_SYMLINK = 0xA000001D


def _nt_drive_form(w):
    # `\??\<drive>:` then the end or `\`
    return (
        len(w) >= 6
        and w[:4] == "\\??\\"
        and ("A" <= w[4] <= "Z" or "a" <= w[4] <= "z")
        and w[5] == ":"
        and (len(w) == 6 or w[6] == "\\")
    )


def _nt_readlink_data(tag, data):
    """libuv 1.52.1 src/win/fs.c `fs__readlink_handle`, ported branch for branch, over a reparse
    point already read (`tag`, and `data`: the substitute name for a symlink or a junction, the
    string list for an app execution alias, the target bytes for a WSL symlink). The target
    string libuv answers, or None where it fails (`ERROR_SYMLINK_NOT_SUPPORTED`):
      - IO_REPARSE_TAG_SYMLINK: any target; `\\??\\<drive>:` loses `\\??\\`, `\\??\\UNC\\`
        becomes `\\\\`, any other form is returned unmodified;
      - IO_REPARSE_TAG_LX_SYMLINK: "Real (Linux) symlink", the target bytes;
      - IO_REPARSE_TAG_MOUNT_POINT: "Only treat junctions that look like \\??\\<drive>:\\ as
        symlink" (a volume mount point `\\??\\Volume{<guid>}` fails), then "Remove leading
        \\??\\";
      - IO_REPARSE_TAG_APPEXECLINK: "String #3 in the list has the target filename", which must be
        an absolute `<drive>:\\` path; fewer strings, an empty one or a relative one fail;
      - any other tag: "Reparse tag does not indicate a symlink."
    """
    if tag == _IO_REPARSE_TAG_SYMLINK:
        w = data
        if len(w) >= 4 and w[:4] == "\\??\\":
            if _nt_drive_form(w):
                w = w[4:]
            elif len(w) >= 8 and w[4:7].upper() == "UNC" and w[7] == "\\":
                w = "\\" + w[7:]
        return w
    if tag == _IO_REPARSE_TAG_LX_SYMLINK:
        # libuv hands the target bytes over as they are and Node makes a string of them as UTF-8
        # (J95-X: one U+FFFD per maximal invalid subpart, not a surrogateescape code point).
        return bytes(data).decode("utf-8", "replace")
    if tag == _IO_REPARSE_TAG_MOUNT_POINT:
        return data[4:] if _nt_drive_form(data) else None
    if tag == _IO_REPARSE_TAG_APPEXECLINK:
        strings = list(data)
        if len(strings) < 3 or strings[0] == "" or strings[1] == "" or strings[2] == "":
            return None
        w = strings[2]
        ok = len(w) >= 3 and ("a" <= w[0] <= "z" or "A" <= w[0] <= "Z") and w[1:3] == ":\\"
        return w if ok else None
    return None


_NT_KERNEL32 = []


def _nt_kernel32():
    """kernel32 with `CreateFileW`, `DeviceIoControl` and `CloseHandle` declared (J95-X): a HANDLE
    travels as a pointer-sized `HANDLE`, not ctypes' default C `int`, and each answer is read as
    the type Windows returns. Built once, on first use; Windows only."""
    if not _NT_KERNEL32:
        import ctypes
        from ctypes import wintypes

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.CreateFileW.argtypes = (
            wintypes.LPCWSTR,
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.LPVOID,
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.HANDLE,
        )
        kernel32.CreateFileW.restype = wintypes.HANDLE
        kernel32.DeviceIoControl.argtypes = (
            wintypes.HANDLE,
            wintypes.DWORD,
            wintypes.LPVOID,
            wintypes.DWORD,
            wintypes.LPVOID,
            wintypes.DWORD,
            ctypes.POINTER(wintypes.DWORD),
            wintypes.LPVOID,
        )
        kernel32.DeviceIoControl.restype = wintypes.BOOL
        kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
        kernel32.CloseHandle.restype = wintypes.BOOL
        _NT_KERNEL32.append(kernel32)
    return _NT_KERNEL32[0]


def _nt_reparse_point(path):
    """(tag, data) of the reparse point at `path`, read as libuv reads it (`CreateFileW` with
    FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS, then `DeviceIoControl
    (FSCTL_GET_REPARSE_POINT)` into a MAXIMUM_REPARSE_DATA_BUFFER_SIZE buffer), or None where
    either fails. Windows only; unmeasured here (a test replaces it)."""
    import ctypes
    import struct
    from ctypes import wintypes

    kernel32 = _nt_kernel32()
    handle = kernel32.CreateFileW(path, 0, 0x7, None, 3, 0x00200000 | 0x02000000, None)
    if handle in (None, wintypes.HANDLE(-1).value):
        return None
    try:
        buf = ctypes.create_string_buffer(16 * 1024)
        got = wintypes.DWORD(0)
        if not kernel32.DeviceIoControl(
            handle, 0x000900A8, None, 0, buf, len(buf), ctypes.byref(got), None
        ):
            return None
        raw = buf.raw[: got.value]
    finally:
        kernel32.CloseHandle(handle)
    tag, length = struct.unpack_from("<IH", raw, 0)

    def name(base, offset, size):
        return raw[base + offset : base + offset + size].decode("utf-16-le", "surrogatepass")

    if tag == _IO_REPARSE_TAG_SYMLINK:
        offset, size = struct.unpack_from("<HH", raw, 8)
        return tag, name(20, offset, size)
    if tag == _IO_REPARSE_TAG_MOUNT_POINT:
        offset, size = struct.unpack_from("<HH", raw, 8)
        return tag, name(16, offset, size)
    if tag == _IO_REPARSE_TAG_APPEXECLINK:
        (count,) = struct.unpack_from("<I", raw, 8)
        strings = raw[12:].decode("utf-16-le", "surrogatepass").split("\0")
        return tag, (strings if count >= 3 else [])
    if tag == _IO_REPARSE_TAG_LX_SYMLINK:
        return tag, raw[12 : 8 + length]
    return tag, None


def _nt_readlink(path):
    """The target libuv's `fs__readlink_handle` answers for `path`, or None (not a link to
    libuv: `lstatSync` follows it, `readlinkSync` fails)."""
    point = _nt_reparse_point(path)
    return None if point is None else _nt_readlink_data(*point)


def _remove_all(path):
    """`std::filesystem::remove_all(path)` as Node's `binding.rmSync` calls it, ported from
    libc++'s `remove_all_impl` (J94-8; J94-4 had the first failure stop the walk, which libc++
    does not do). The path is opened as a directory without following a link (`O_DIRECTORY |
    O_NOFOLLOW`): a file or a symlink (ENOTDIR / ELOOP) is unlinked, the link itself and never
    what it names; any other failure to open (an unreadable directory: EACCES) is the answer. A
    directory's entries are each removed the same way, in the order the directory gives them,
    a failure among them NOT stopping the walk (libc++ clears the error at the next `readdir`),
    then the directory itself is removed; its failure (ENOTEMPTY when an entry stayed) is the
    answer. Returns the OSError the walk ends with, or None.

    Windows keeps J94-4's walk (the first failure ends it; unmeasured), with one correction
    (J94-OF, owner ruling 2026-12-04): `os.lstat` reports a directory junction as a directory
    (`S_IFDIR`; CPython sets `S_IFLNK` only for `IO_REPARSE_TAG_SYMLINK`), so the walk entered it
    and removed its TARGET's entries, where MSVC's `remove_all` removes a symlink or junction as
    the link. Now any name-surrogate reparse point (`_nt_link`: a symlink, a junction) is removed
    as the link itself, never entered: `os.rmdir` when it is directory-flavoured
    (`FILE_ATTRIBUTE_DIRECTORY`), else `os.unlink`. Every entry of a directory comes back through
    this test (no `DirEntry.is_dir`, which calls a junction a directory). Unmeasured on Windows
    until CI runs `test_remove_all_a_real_junction_keeps_its_target` (nt only)."""
    if _os.name == "nt":
        try:
            st = _os.lstat(path)
            if _nt_link(st):
                if getattr(st, "st_file_attributes", 0) & _stat.FILE_ATTRIBUTE_DIRECTORY:
                    _os.rmdir(path)
                else:
                    _os.unlink(path)
            elif _stat.S_ISDIR(st.st_mode):
                with _os.scandir(path) as entries:
                    for entry in entries:
                        error = _remove_all(_os.path.join(path, entry.name))
                        if error is not None:
                            return error
                _os.rmdir(path)
            else:
                _os.unlink(path)
        except OSError as error:
            return error
        return None
    flags = _os.O_RDONLY | _os.O_DIRECTORY | _os.O_NOFOLLOW | getattr(_os, "O_CLOEXEC", 0)
    try:
        fd = _os.open(path, flags)
    except OSError as error:
        if error.errno not in (_errno.ENOTDIR, _errno.ELOOP):
            return error
        try:
            _os.unlink(path)
        except OSError as failed:
            return failed
        return None
    try:
        names = _os.listdir(fd)
    except OSError:
        names = []
    finally:
        _os.close(fd)
    for name in names:
        _remove_all(_os.path.join(path, name))
    try:
        _os.rmdir(path)
    except OSError as error:
        return error
    return None


def rm_sync(path, options=_JS_UNDEFINED, *_):
    """`fs.rmSync(path, {force: true})`: a file or symlink unlinked, a missing path ignored; a
    directory is refused (Node's ERR_FS_EISDIR, here CPython's IsADirectoryError, both an error with
    a string `code`). J94-4: `{recursive: true, force: true}` is Node's `binding.rmSync` with
    `recursive` (Node v26, src/node_file.cc): a missing path is nothing to do; else
    `std::filesystem::remove_all` once (`maxRetries` 0), which `_remove_all` ports, a missing
    path (ENOENT) answering as done and the failure the walk ends with raised as CPython's
    OSError. Any other options are outside the subset. J95-J: on Windows `{force: true}` removes a
    directory junction as the link (Node: `lstatSync` calls it a link, so no ERR_FS_EISDIR), where
    `os.lstat`'s `S_IFDIR` raised IsADirectoryError."""
    if (
        isinstance(options, dict)
        and len(options) == 2
        and options.get("recursive") is True
        and options.get("force") is True
    ):
        path = _node_path(path, "fs.rmSync")
        error = _remove_all(path)
        if error is not None and error.errno != _errno.ENOENT:
            raise error
        return _JS_UNDEFINED
    if not (isinstance(options, dict) and set(options) == {"force"} and options["force"] is True):
        raise TypeError(
            "crabpot: fs.rmSync without exactly {force: true} or {recursive: true, force: true}"
            " is outside the subset"
        )
    path = _node_path(path, "fs.rmSync")
    try:
        st = _os.lstat(path)
    except FileNotFoundError:
        return _JS_UNDEFINED
    if _stat.S_ISDIR(st.st_mode):
        if not (_os.name == "nt" and _nt_link(st)):
            raise IsADirectoryError(_errno.EISDIR, _os.strerror(_errno.EISDIR), path)
        # J95-J: a junction (`S_IFDIR` to CPython) is a link to Node's `lstatSync` and
        # `file_type::junction` to MSVC's `symlink_status`, so Node removes it as the link,
        # `_remove_all`'s way (unmeasured on Windows)
        try:
            _os.rmdir(path)
        except FileNotFoundError:
            pass
        return _JS_UNDEFINED
    try:
        _os.unlink(path)
    except FileNotFoundError:
        pass
    return _JS_UNDEFINED


def link_sync(existing, new, *_):
    """`fs.linkSync(existing, new)`: link(2), as `os.link` calls it."""
    _os.link(
        _node_path(existing, "fs.linkSync", "existingPath"),
        _node_path(new, "fs.linkSync", "newPath"),
    )
    return _JS_UNDEFINED


_OPEN_FLAGS = {
    "r": _os.O_RDONLY,
    "r+": _os.O_RDWR,
    "w": _os.O_TRUNC | _os.O_CREAT | _os.O_WRONLY,
    "wx": _os.O_TRUNC | _os.O_CREAT | _os.O_WRONLY | _os.O_EXCL,
    "w+": _os.O_TRUNC | _os.O_CREAT | _os.O_RDWR,
    "a": _os.O_APPEND | _os.O_CREAT | _os.O_WRONLY,
    "ax": _os.O_APPEND | _os.O_CREAT | _os.O_WRONLY | _os.O_EXCL,
    "a+": _os.O_APPEND | _os.O_CREAT | _os.O_RDWR,
}
# libuv opens every file in binary mode on Windows; the C runtime's default there is text.
_BINARY = getattr(_os, "O_BINARY", 0)


def open_sync(path, flags="r", mode=_JS_UNDEFINED, *rest):
    """`fs.openSync(path, flags[, mode])`: Node's `stringToFlags` for the flags listed above, the
    mode handed to open(2) as Node hands it (0o666, Node's default, when none is given; J93-4: the
    checkpoint lock's 0o644), under the umask, binary on Windows; the descriptor is an int."""
    if mode is _JS_UNDEFINED:
        mode = 0o666
    if rest or flags not in _OPEN_FLAGS or isinstance(mode, bool) or not isinstance(mode, int):
        raise TypeError(
            f"crabpot: fs.openSync with flags {flags!r} or that mode is outside the subset"
        )
    return _os.open(_node_path(path, "fs.openSync"), _OPEN_FLAGS[flags] | _BINARY, mode)


def open_in_place(file, *_):
    """`openInPlace(file)` (storage/appendseams.ts): `a+`, but not through a link, nor to a file
    that has a second name, nor to what is no regular file."""
    path = _node_path(file, "fs.openSync")
    flags = _OPEN_FLAGS["a+"] | _BINARY | getattr(_os, "O_NOFOLLOW", 0)
    fd = _os.open(path, flags, 0o666)
    try:
        st = _os.fstat(fd)
        if not _stat.S_ISREG(st.st_mode):
            raise OSError(_errno.EINVAL, "Not a regular file", file)
        if st.st_nlink > 1:
            raise OSError(_errno.EMLINK, _os.strerror(_errno.EMLINK), file)
        if _stat.S_ISLNK(_os.lstat(_os.path.dirname(path) or _os.curdir).st_mode):
            raise OSError(_errno.ELOOP, _os.strerror(_errno.ELOOP), file)
    except BaseException:
        _os.close(fd)
        raise
    return fd


_F_BARRIERFSYNC = 85  # <sys/fcntl.h> on darwin; the `fcntl` module does not name it


def _uv_fsync(fd):
    """What `fs.fsyncSync` does, libuv's `uv__fs_fsync` (#351, J101-X): on darwin
    `fcntl(fd, F_FULLFSYNC)`, which asks the drive to flush its own cache (plain fsync(2) there
    only hands the data to the drive), then, if that fails, `fcntl(fd, F_BARRIERFSYNC)`, then
    fsync(2); elsewhere fsync(2) (Linux: libuv's `fsync`; Windows: `os.fsync` is `_commit`, which
    is `FlushFileBuffers`, libuv's call). A failure is the last call's OSError, as libuv reports
    the last call's error. `fcntl.fcntl` and `os.fsync` are looked up when called, so a test that
    patches either sees them."""
    if _sys.platform == "darwin":
        import fcntl as _fcntl

        try:
            _fcntl.fcntl(fd, _fcntl.F_FULLFSYNC)
            return
        except OSError:
            pass
        try:
            _fcntl.fcntl(fd, _F_BARRIERFSYNC)
            return
        except OSError:
            pass
    _os.fsync(fd)


def fsync_sync(fd, *_):
    """`fs.fsyncSync(fd)` (J94-4): libuv's fsync (`_uv_fsync`: F_FULLFSYNC on darwin, fsync(2)
    elsewhere, J101-X); a failure is CPython's OSError."""
    if isinstance(fd, bool) or not isinstance(fd, int):
        raise TypeError("crabpot: fs.fsyncSync of anything but a descriptor is outside the subset")
    _uv_fsync(fd)
    return _JS_UNDEFINED


def close_sync(fd, *_):
    """`fs.closeSync(fd)`: `os.close`."""
    if isinstance(fd, bool) or not isinstance(fd, int):
        raise TypeError("crabpot: fs.closeSync of anything but a descriptor is outside the subset")
    _os.close(fd)
    return _JS_UNDEFINED


def write_sync(fd, data, *rest):
    """`fs.writeSync(fd, buffer)`: ONE write(2) of the whole buffer at the descriptor's position,
    answering the count written, as Node's single `writeBuffer` call does (neither loops). J93-4:
    `fs.writeSync(fd, string)` is Node's `writeString`, ONE write(2) of the string's UTF-8
    (`_node_utf8`: a lone surrogate as U+FFFD's bytes), answering the count written. J94-4:
    `fs.writeSync(fd, buffer, offset, length)` is ONE write(2) of `buffer[offset:offset + length]`
    at the descriptor's position, for integer `offset` and `length` inside the buffer (Node's
    range checks pass); any other pair is outside the subset."""
    if not rest and isinstance(data, str):
        return _os.write(fd, _node_utf8(data))
    if len(rest) == 2 and isinstance(data, (bytes, bytearray, memoryview)):
        offset, length = rest
        if (
            type(offset) is int
            and type(length) is int
            and 0 <= offset <= len(data)
            and 0 <= length <= len(data) - offset
        ):
            return _os.write(fd, memoryview(data)[offset : offset + length])
        raise TypeError("crabpot: fs.writeSync with that offset or length is outside the subset")
    if rest or not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("crabpot: fs.writeSync of anything but (fd, buffer) is outside the subset")
    return _os.write(fd, data)


def read_sync(fd, buffer, offset, length, position, *_):
    """`fs.readSync(fd, buffer, offset, length, position)`: one read of up to `length` bytes into
    `buffer[offset:]`, at `position` (pread) when it is a number, answering the count read."""
    if not isinstance(buffer, bytearray) or not all(
        isinstance(v, int) and not isinstance(v, bool) for v in (offset, length)
    ):
        raise TypeError(
            "crabpot: fs.readSync of anything but (fd, Buffer.alloc, int, int, pos)"
            " is outside the subset"
        )
    if offset < 0 or length < 0 or offset + length > len(buffer):
        raise TypeError("crabpot: fs.readSync out of the buffer's bounds is outside the subset")
    if isinstance(position, (int, float)) and not isinstance(position, bool) and position >= 0:
        pos = int(position)
        if hasattr(_os, "pread"):
            data = _os.pread(fd, length, pos)
        else:  # Windows: libuv reads at the offset and restores the file pointer
            here = _os.lseek(fd, 0, _os.SEEK_CUR)
            try:
                _os.lseek(fd, pos, _os.SEEK_SET)
                data = _os.read(fd, length)
            finally:
                _os.lseek(fd, here, _os.SEEK_SET)
    elif position is None or position is _JS_UNDEFINED:
        data = _os.read(fd, length)
    else:
        raise TypeError("crabpot: fs.readSync at that position is outside the subset")
    buffer[offset : offset + len(data)] = data
    return len(data)


def append_file_sync(path, data, *rest):
    """`fs.appendFileSync(path, buffer)`: opened `a` (mode 0o666, binary), the whole buffer written
    (Node loops until it is), closed. J95-6: `(path, string)` too, the string's UTF-8 as Node's
    default encoding writes it (a lone surrogate as U+FFFD's three bytes)."""
    if not rest and isinstance(data, str):
        data = _node_utf8(data)
    if rest or not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError(
            "crabpot: fs.appendFileSync of anything but (path, buffer) or (path, string) is outside"
            " the subset"
        )
    fd = _os.open(_node_path(path, "fs.appendFileSync"), _OPEN_FLAGS["a"] | _BINARY, 0o666)
    try:
        view = memoryview(data)
        while len(view):
            view = view[_os.write(fd, view) :]
    finally:
        _os.close(fd)
    return _JS_UNDEFINED


def read_file_bytes(path):
    """`fs.readFileSync(path)` with no encoding: every byte; a failure is CPython's OSError."""
    with open(_node_path(path, "fs.readFileSync"), "rb") as handle:
        return handle.read()


def _posix_dirname(path):
    """`path.posix.dirname` (lib/path.js), statement for statement. J90-P7B: a path that does not
    end in `/` and whose last `/` is past its second unit is everything before that `/` (the loop
    stops there, at its first slash after a non-slash), found in C."""
    if path and path[-1] != "/":
        cut = path.rfind("/")
        if cut > 1:
            return path[:cut]
    if not path:
        return "."
    has_root = path[0] == "/"
    end = -1
    matched_slash = True
    for i in range(len(path) - 1, 0, -1):
        if path[i] == "/":
            if not matched_slash:
                end = i
                break
        else:
            matched_slash = False
    if end == -1:
        return "/" if has_root else "."
    if has_root and end == 1:
        return "//"
    return path[:end]


def _posix_basename(path):
    """`path.posix.basename` (lib/path.js) with no suffix argument. J90-P7B: a path that does not
    end in `/` is everything after its last `/` (the loop's `end` is its length, `start` one past
    that slash), found in C."""
    if path and path[-1] != "/":
        return path[path.rfind("/") + 1 :]
    start = 0
    end = -1
    matched_slash = True
    for i in range(len(path) - 1, -1, -1):
        if path[i] == "/":
            if not matched_slash:
                start = i + 1
                break
        elif end == -1:
            matched_slash = False
            end = i + 1
    if end == -1:
        return ""
    return path[start:end]


def _win32_dirname(path):
    """`path.win32.dirname` (lib/path.js), statement for statement."""
    length = len(path)
    if length == 0:
        return "."
    root_end = -1
    offset = 0
    code = path[0]
    if length == 1:
        return path if _win32_separator(code) else "."
    if _win32_separator(code):
        root_end = offset = 1
        if _win32_separator(path[1]):
            j = 2
            last = j
            while j < length and not _win32_separator(path[j]):
                j += 1
            if j < length and j != last:
                last = j
                while j < length and _win32_separator(path[j]):
                    j += 1
                if j < length and j != last:
                    last = j
                    while j < length and not _win32_separator(path[j]):
                        j += 1
                    if j == length:
                        return path
                    if j != last:
                        root_end = offset = j + 1
    elif code.isascii() and code.isalpha() and path[1] == ":":
        root_end = 3 if length > 2 and _win32_separator(path[2]) else 2
        offset = root_end
    end = -1
    matched_slash = True
    for i in range(length - 1, offset - 1, -1):
        if _win32_separator(path[i]):
            if not matched_slash:
                end = i
                break
        else:
            matched_slash = False
    if end == -1:
        if root_end == -1:
            return "."
        end = root_end
    return path[:end]


def _win32_basename(path):
    """`path.win32.basename` (lib/path.js) with no suffix argument."""
    start = 0
    end = -1
    matched_slash = True
    if len(path) >= 2 and path[0].isascii() and path[0].isalpha() and path[1] == ":":
        start = 2
    for i in range(len(path) - 1, start - 1, -1):
        if _win32_separator(path[i]):
            if not matched_slash:
                start = i + 1
                break
        elif end == -1:
            matched_slash = False
            end = i + 1
    if end == -1:
        return ""
    return path[start:end]


def path_dirname(path, *_):
    """`path.dirname(path)` (Node's lib/path.js, ported): posix on POSIX, win32 on Windows."""
    if not isinstance(path, str):
        raise TypeError("crabpot: path.dirname of anything but a string is outside the subset")
    return _win32_dirname(path) if _os.name == "nt" else _posix_dirname(path)


def path_basename(path, *rest):
    """`path.basename(path)` (Node's lib/path.js, ported, no suffix)."""
    if rest or not isinstance(path, str):
        raise TypeError("crabpot: path.basename of anything but one string is outside the subset")
    return _win32_basename(path) if _os.name == "nt" else _posix_basename(path)


def _zlib_error(message, code):
    error = _JsError(message)
    error.code = code
    return error


def gzip_sync(data, *rest):
    """`zlib.gzipSync(buffer)`: a gzip member with mtime 0 (`gzip.compress(mtime=0)`). Node's zlib
    (Chromium's) writes a different deflate stream for the same input, which no Python library
    reproduces: only the DECOMPRESSED bytes are compared, a ruled difference (`storage-log`)."""
    if rest or not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("crabpot: zlib.gzipSync of anything but a buffer is outside the subset")
    return _gzip.compress(bytes(data), mtime=0)


def gunzip_sync(data, options=_JS_UNDEFINED, *rest):
    """`zlib.gunzipSync(buffer)`, also with `{ maxOutputLength }` (over it `ERR_BUFFER_TOO_LARGE`, and
    no more than that is unpacked): every member decompressed and joined, trailing zero padding
    ignored (`gzip.decompress`). Where Node refuses, this refuses with Node's error code: empty or
    truncated input is `Z_BUF_ERROR` (CPython returns b"" for the empty one), a bad header, CRC or
    trailing garbage `Z_DATA_ERROR`. NOT exact on two hand-crafted shapes neither runtime writes
    (J88-RF F5, docs/porting.md): Node ends the input at a zero byte after a member, so a member,
    a zero, then a non-zero byte reads as that member (this refuses it), and a member, a zero, a
    second member reads as the first alone (this reads both)."""
    if rest or not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("crabpot: zlib.gunzipSync of anything but a buffer is outside the subset")
    if options is not _JS_UNDEFINED and (
        not isinstance(options, dict) or list(options) != ["maxOutputLength"]
    ):
        raise TypeError("crabpot: zlib.gunzipSync options but maxOutputLength are outside the subset")
    data = bytes(data)
    if not data:
        raise _zlib_error("unexpected end of file", "Z_BUF_ERROR")
    try:
        if options is _JS_UNDEFINED:
            return _gzip.decompress(data)
        most = int(options["maxOutputLength"])
        with _gzip.GzipFile(fileobj=_io.BytesIO(data)) as file:
            out = file.read(most + 1)
    except EOFError:
        raise _zlib_error("unexpected end of file", "Z_BUF_ERROR") from None
    except (OSError, _zlib.error):
        raise _zlib_error("incorrect header check", "Z_DATA_ERROR") from None
    if len(out) > most:
        text = f"Cannot create a Buffer larger than {most} bytes"
        raise _zlib_error(text, "ERR_BUFFER_TOO_LARGE")
    return out


def _inflate(data, options, rest, wbits):
    """J105-PT68: both `inflate*Sync` calls with `finishFlush: Z_SYNC_FLUSH`: what the data gives until
    the stream or the data ends; zlib's refusal is an Error with Node's code. With `maxOutputLength`
    no more than that is made, and a longer output is Node's error of that code."""
    most = options.get("maxOutputLength", -1) if isinstance(options, dict) else None
    if rest or not isinstance(data, (bytes, bytearray, memoryview)) or options not in (
        {"finishFlush": 2},
        {"finishFlush": 2, "maxOutputLength": most},
    ):
        raise TypeError("crabpot: zlib.inflateSync without finishFlush: Z_SYNC_FLUSH is outside the subset")
    try:
        out = _zlib.decompressobj(wbits).decompress(data, most + 1)
    except _zlib.error as error:
        raise _zlib_error(str(error), "Z_DATA_ERROR") from None
    if 0 <= most < len(out):
        raise _zlib_error(f"Cannot create a Buffer larger than {most} bytes", "ERR_BUFFER_TOO_LARGE")
    return out


def inflate_sync(data, options=_JS_UNDEFINED, *rest):
    """`zlib.inflateSync(buffer, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength? })`."""
    return _inflate(data, options, rest, 15)


def inflate_raw_sync(data, options=_JS_UNDEFINED, *rest):
    """`zlib.inflateRawSync(buffer, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength? })`."""
    return _inflate(data, options, rest, -15)


def random_bytes(size, *rest):
    """`crypto.randomBytes(size)`: `os.urandom` (both read the OS CSPRNG)."""
    if rest or isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise TypeError("crabpot: crypto.randomBytes of anything but a count is outside the subset")
    return _os.urandom(size)


def buffer_from(value, encoding=_JS_UNDEFINED, *_):
    """`Buffer.from(string, 'utf8')`: the string's UTF-8, a lone surrogate written as U+FFFD's three
    bytes (EF BF BD), as Node's encoder writes it. J94-8: `Buffer.from(buffer)` (a Buffer or a
    `Uint8Array`, no second argument): a copy of its bytes."""
    if encoding is _JS_UNDEFINED and isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value)
    if encoding is _JS_UNDEFINED and type(value).__name__ == "_JsBinUint8Array":
        return bytes(value._js_view)
    if encoding == "latin1" and isinstance(value, str):
        # J96-4: `(string, 'latin1')`: one byte per UTF-16 code unit, its low 8 bits (Node's
        # `latin1` writer). docread's magic numbers are spelled this way.
        if value.isascii() or max(value) <= "\xff":
            return value.encode("latin-1")
        return bytes(ord(unit) & 0xFF for unit in _js_code_units(value))
    if encoding == "hex" and isinstance(value, str):
        # Node stops at the first pair that is not two digits; such a string stays loud here.
        # `fromhex` skips white space, which the length shows.
        try:
            data = bytes.fromhex(value)
        except ValueError:
            data = b""
        if 2 * len(data) != len(value):
            raise TypeError("crabpot: Buffer.from of a string that is not hex pairs is outside the subset")
        return data
    if not isinstance(value, str) or encoding not in (_JS_UNDEFINED, "utf8", "utf-8"):
        raise TypeError("crabpot: Buffer.from of anything but a string as utf8 is outside the subset")
    # J94-4P: the strict encode first, which refuses exactly a code point in U+D800..U+DFFF
    # (`UnicodeEncodeError`); only then the scan that writes each as U+FFFD (EF BF BD).
    try:
        return value.encode("utf-8")
    except UnicodeEncodeError:
        pass
    value = "".join("\ufffd" if 0xD800 <= ord(c) <= 0xDFFF else c for c in value)
    return value.encode("utf-8")


def buffer_concat(items, *rest):
    """`Buffer.concat(list)`: one new buffer holding each in order."""
    buffers = isinstance(items, list) and all(
        isinstance(b, (bytes, bytearray, memoryview)) for b in items
    )
    if rest or not buffers:
        raise TypeError(
            "crabpot: Buffer.concat of anything but a list of buffers is outside the subset"
        )
    return b"".join(items)


def buffer_alloc(size, *rest):
    """`Buffer.alloc(size)`: `size` zero bytes, writable in place (`bytearray`)."""
    if rest or isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise TypeError("crabpot: Buffer.alloc of anything but a count is outside the subset")
    return bytearray(size)


def buffer_alloc_unsafe(size, *rest):
    """`Buffer.allocUnsafe(size)` (J95-2): `size` writable bytes whose contents Node leaves
    unspecified; zero bytes here (`bytearray`), one of the contents Node may hand out. The one
    caller keeps only the bytes `readSync` filled."""
    if rest or isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise TypeError("crabpot: Buffer.allocUnsafe of anything but a count is outside the subset")
    return bytearray(size)


def process_env_all():
    """`process.env` as a value (only read): this process's environment as a plain object."""
    return dict(_os.environ)


def process_pid():
    """`process.pid`: this process's id (`os.getpid()`), each runtime its own."""
    return _os.getpid()


# pyfs.ts is the CPython OS seam: each of these is the CPython call it ports (its doc comment).


def py_exists(path):
    """`pyExists` (runtime-ts/src/memory/pyfs.ts): `Path.exists()`, which it ports — 3.12's, whose
    EACCES raises (3.14 answers `False`; `stdlib312.path_exists`)."""
    return _stdlib312().path_exists(_pathlib.Path(path))


def py_is_dir(path):
    """`pyIsDir` (runtime-ts/src/memory/pyfs.ts): `Path.is_dir()`, which it ports — 3.12's
    (`stdlib312.path_is_dir`)."""
    return _stdlib312().path_is_dir(_pathlib.Path(path))


@_functools.lru_cache(maxsize=8192)
def _pure_join(parts):
    return str(_pathlib.PurePath(*parts))


def py_join(*parts):
    """`pyJoin` (runtime-ts/src/memory/pyfs.ts): `str(PurePath(*parts))`, which it ports.

    J89-5: memoised for string parts. `PurePath` is pure (no filesystem access, the same string
    for the same parts on one OS), so the cache answers exactly what it computes; a layer's
    listing joins the same directory and names on every recall (`native.ts`'s `listing`)."""
    if all(type(p) is str for p in parts):
        return _pure_join(parts)
    return str(_pathlib.PurePath(*parts))


def py_parent(path):
    """`pyParent` (runtime-ts/src/memory/pyfs.ts): `str(PurePath(path).parent)`."""
    return str(_pathlib.PurePath(path).parent)


def py_name(path):
    """`pyName` (runtime-ts/src/memory/pyfs.ts): `PurePath(path).name`."""
    return _pathlib.PurePath(path).name


_OSERROR_SUBCLASS = {
    "EACCES": "PermissionError",
    "EAGAIN": "BlockingIOError",
    "ECHILD": "ChildProcessError",
    "EEXIST": "FileExistsError",
    "EINTR": "InterruptedError",
    "EISDIR": "IsADirectoryError",
    "ENOENT": "FileNotFoundError",
    "ENOTDIR": "NotADirectoryError",
    "EPERM": "PermissionError",
    "EPIPE": "BrokenPipeError",
    "ESRCH": "ProcessLookupError",
}


def os_error_class_name(code, *_):
    """`osErrorClassName` (runtime-ts/src/memory/pyfs.ts): the class CPython's `OSError.__new__`
    picks for an errno name, from the same table, `OSError` for any other."""
    return _OSERROR_SUBCLASS.get(code, "OSError") if isinstance(code, str) else "OSError"


# `PyOSError` (pyfs.ts) is the port of CPython's OSError, so `x instanceof PyOSError` is
# `isinstance(x, OSError)`.
PyOSError = OSError


def bantamkit_dir_for(path):
    """`bantamkitDirFor` (runtime-ts/src/memory/store.ts), for a call that compiles its importer
    without store.ts (crabpot's G2 tests; since J89-4b the committed event log imports the compiled
    store): `bantamkit.memory.store.bantamkit_dir_for`, the shim over the generated function, as a
    string or `null`."""
    from ..memory.store import bantamkit_dir_for as _for

    found = _for(_pathlib.Path(path))
    return None if found is None else str(found)


def ensure_bantamkit_gitignore(directory, created, *_):
    """`ensureBantamkitGitignore` (runtime-ts/src/memory/store.ts), for a call that compiles its
    importer without store.ts (see `bantamkit_dir_for`): the shim over the generated function."""
    from ..memory.store import ensure_bantamkit_gitignore as _ensure

    _ensure(_pathlib.Path(directory), created=bool(created))
    return _JS_UNDEFINED


# ---------------------------------------------------------------- J89-2 (#316 G3): usage, retrieval


# `pyRoundFloat9` (runtime-ts/src/pysem.ts), CPython's `round(x, 9)`: moved to the runtime as
# `_js_py_round_float9`, unchanged (#316 G4, J90-P7B), so a compiled build compiles it (a recall
# rounds every score: 10,000 calls at 5,000 facts, each a call into this interpreted module).
py_round_float9 = _js_py_round_float9


def py_log(x, *_):
    """`pyLog` (pysem.ts): CPython's `math.log`, which it ports."""
    return _math.log(_js_num(x))


def py_log1p(x, *_):
    """`pyLog1p` (pysem.ts): CPython's `math.log1p`, which it ports."""
    return _math.log1p(_js_num(x))


def py_pow(x, y, *_):
    """`pyPow` (pysem.ts): CPython's `float ** float`, which it ports, except where `**` overflows:
    there CPython raises OverflowError and Node's `Math.pow` answers Infinity, and since J89-3 this
    answers Infinity too (the base is not negative, so an overflow is +Infinity). Every other
    result, a ZeroDivisionError included, is CPython's. A negative base is refused: Python's answer
    there is a complex number."""
    base = float(_js_num(x))
    if base < 0:
        raise TypeError("crabpot: pyPow of a negative base is outside the subset")
    try:
        return base ** float(_js_num(y))
    except OverflowError:
        return _math.inf


def py_halved(ms, days, *_):
    """`pyHalved` (pysem.ts): `0.5 ** (ms / 1000 / 86400 / days)`, Infinity where `**` overflows,
    as `py_pow`."""
    try:
        return 0.5 ** (_js_num(ms) / 1000 / 86400.0 / _js_num(days))
    except OverflowError:
        return _math.inf


def py_nfkc_lower(text, *_):
    """`pyNfkcLower` (pysem.ts): `unicodedata.normalize('NFKC', text).lower()`, which it ports.

    J91-3 (#341): `str.lower` of the normalized text, the base method, so the answer is an exact
    `str` even for a `str` subclass (whose `normalize` may answer the argument itself): the row's
    `str` contract. For an exact `str` it is the same call. By Unicode 15.0 on every interpreter."""
    if _UCD_15 or text.isascii():
        return str.lower(_unicodedata.normalize("NFKC", text))
    return _ucd15_nfkc_lower(text)


def py_wordchar(ch, *_):
    """`pyWordchar` (pysem.ts): `unicodedata.category(ch)[0] in 'LNM'` for one code point, by
    Unicode 15.0 on every interpreter."""
    return _category(ch)[0] in "LNM"


def py_mark(ch, *_):
    """`pyMark` (pysem.ts): `unicodedata.category(ch) in ('Mn', 'Mc')` for one code point (J94-3),
    by Unicode 15.0 on every interpreter."""
    return _category(ch) in ("Mn", "Mc")


def _os_text(text):
    """`text` with each lone surrogate as the OS receives it (`_os_char`). J90-P5: a text the strict
    UTF-8 codec encodes holds no surrogate code point (it refuses exactly those), so it is its own
    answer, found at C speed."""
    if text.isascii():
        return text
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        return "".join(_os_char(c) if 0xD800 <= ord(c) <= 0xDFFF else c for c in text)
    return text


def py_realpath(path, *_):
    """`pyRealpath` (runtime-ts/src/memory/pyfs.ts): `os.path.realpath(path)` (strict=False), which
    it ports (J89-1F), of the path as the OS receives it (the G2 path policy, `_os_char`)."""
    if not isinstance(path, str):
        raise TypeError("crabpot: pyRealpath of anything but a string path is outside the subset")
    return _os.path.realpath(_os_text(path))


_HASHES = {"sha256": _hashlib.sha256, "sha1": _hashlib.sha1}


class Hash(_JsObject):
    """`crypto.createHash('sha256' | 'sha1')`: `update(string[, 'utf8'])`, `update(string,
    'latin1')` (J95-7B) or `update(buffer)`, then `digest('hex')` once."""

    _js_name = "Hash"
    _js_own = frozenset({"update", "digest"})
    _js_own_methods = frozenset({"update", "digest"})

    def __init__(self, algorithm, *_):
        if algorithm not in _HASHES:
            raise TypeError(
                "crabpot: createHash of anything but 'sha256' or 'sha1' is outside the subset"
            )
        object.__setattr__(self, "_js_hash", _HASHES[algorithm]())

    def _live(self):
        if self._js_hash is None:
            raise TypeError("crabpot: a Hash used after digest() is outside the subset")
        return self._js_hash

    def update(self, data, encoding=_JS_UNDEFINED, *_):
        if isinstance(data, (bytes, bytearray, memoryview)) and encoding is _JS_UNDEFINED:
            # J89-5a: a Buffer is hashed as its bytes (queries.ts: a sidecar, a fact file).
            self._live().update(data)
            return self
        if isinstance(data, str) and encoding == "latin1":
            # J95-7B: Node's latin1 writes the low byte of each UTF-16 code unit (`_latin1`).
            self._live().update(_latin1(data))
            return self
        if not isinstance(data, str) or encoding not in (_JS_UNDEFINED, "utf8", "utf-8"):
            raise TypeError(
                "crabpot: hash.update of anything but a string ('utf8', the default, or 'latin1')"
                " or a Buffer is outside the subset"
            )
        # Node's UTF-8, a lone surrogate as U+FFFD, under the G2 path policy (`_os_char`): a POSIX
        # surrogateescape code point is the real byte it stands for.
        self._live().update(_hash_bytes(data))
        return self

    def digest(self, encoding=_JS_UNDEFINED, *_):
        if encoding != "hex":
            raise TypeError("crabpot: hash.digest of anything but 'hex' is outside the subset")
        out = self._live().hexdigest()
        object.__setattr__(self, "_js_hash", None)
        return out


def _latin1(text):
    """A string's bytes as Node's `latin1` encoding writes them: the low byte of each UTF-16 code
    unit (an astral character is two units, a surrogate pair)."""
    try:
        return text.encode("latin-1")
    except UnicodeEncodeError:
        pass
    out = bytearray()
    for ch in text:
        code = ord(ch)
        if code > 0xFFFF:
            code -= 0x10000
            out.append((0xD800 + (code >> 10)) & 0xFF)
            out.append((0xDC00 + (code & 0x3FF)) & 0xFF)
        else:
            out.append(code & 0xFF)
    return bytes(out)


def _hash_bytes(text):
    """The bytes `Hash.update(text, 'utf8')` hashes: `_os_text(text)` as UTF-8 with
    surrogateescape. J90-P5: a string with no surrogate code point is its own `_os_text` (only a
    surrogate is changed there), and its strict UTF-8 is what surrogateescape writes, so strict
    `encode()` answers it at C speed; the strict codec refuses exactly the surrogates, which take
    the per-character path."""
    try:
        return text.encode("utf-8")
    except UnicodeEncodeError:
        return _os_text(text).encode("utf-8", "surrogateescape")


def hash_hex(algorithm, data):
    """J90-P2: `createHash(algorithm).update(data, 'utf8').digest('hex')` in one call (crabpot
    lowers that chain, `algorithm` a literal `'sha256'` or `'sha1'`, to it): a `str` is hashed as
    its bytes at once (J90-P5: any `str`, through `_hash_bytes`, not only an ASCII one); anything
    else is the three calls, with their refusals."""
    if type(data) is str:
        return _HASHES[algorithm](_hash_bytes(data)).hexdigest()
    return Hash(algorithm).update(data, "utf8").digest("hex")


def py_path_sha256(path, *_):
    """`pyPathSha256` (runtime-ts/src/memory/pyfs.ts, J103-K2): sha256, in hex, of the bytes the OS
    receives for `path` under the G2 path policy (`_hash_bytes`: `os.fsencode` of `_os_text`)."""
    if not isinstance(path, str):
        raise TypeError("crabpot: pyPathSha256 of anything but a string path is outside the subset")
    return _hashlib.sha256(_hash_bytes(path)).hexdigest()


def hash_hex_int(algorithm, data, digits):
    """J91-2 (#341): `parseInt(createHash(algorithm).update(data, 'utf8').digest('hex').slice(0,
    digits), 16)` in one call (crabpot lowers that chain to it, `digits` a whole literal in `[1, 13]`):
    the int the digest's first `digits` hex digits spell, `hash_hex`'s bytes hashed. A digest has at
    least 20 bytes (40 hex digits), so the slice is `digits` lower-case hex digits and `parseInt`
    reads them all; for an even count they are the first `digits / 2` digest bytes, big-endian,
    which `int.from_bytes` reads without the hex text. Anything but a `str` is `hash_hex`'s answer
    (or its refusal) read the same way."""
    if type(data) is str:
        digest = _HASHES[algorithm](_hash_bytes(data))
        if digits & 1:
            return int(digest.hexdigest()[:digits], 16)
        return int.from_bytes(digest.digest()[: digits >> 1], "big")
    return int(hash_hex(algorithm, data)[:digits], 16)


def create_hash(algorithm, *_):
    """`crypto.createHash(algorithm)`: a `Hash`, `'sha256'` or `'sha1'`."""
    return Hash(algorithm)


# --------------------------------------------------------------------------------------------
# J96-4 (#316 G8): docread's seams (runtime-ts/src/docseams.ts, not compiled). Every function
# here is the hand-written reader's own code (`bantamkit/docread.py`, imported on first use) or
# the CPython call it made, so the generated reader answers as the hand-written one did. The
# library errors a compiled `catch` must see are restated as classes that subclass BOTH the
# library's class and `_JsError`: the compiled code catches them, and one that escapes is still
# the class the hand-written reader let through.


def _docread_module():
    from .. import docread as module

    return module


def _doc_error_class(name, bases, js_name, own=frozenset()):
    def __init__(self, message=_JS_UNDEFINED, *_):
        _JsError.__init__(self, message)

    return type(
        name,
        (_JsError, *bases),
        {
            "__doc__": f"docread's `{js_name}` (docseams.ts) as the library's class.",
            "__module__": __name__,
            "__init__": __init__,
            "_js_name": js_name,
            "_js_own": frozenset(own),
            "_js_own_methods": frozenset(),
            "name": js_name,
        },
    )


import xml.etree.ElementTree as _ET  # noqa: E402
import zipfile as _zipfile  # noqa: E402

DocBadZipFile = _zipfile.BadZipFile
DocXmlParseError = _ET.ParseError
DocXmlEncodingError = _doc_error_class("LookupError", (LookupError,), "LookupError")
DocZipMemberUnreadable = RuntimeError


class DocZipNameNotUtf8(_JsError, ValueError):
    """`ZipNameNotUtf8` (G8 DZ3, J98-2): `ZipFile()`'s `UnicodeDecodeError` for a central-directory
    name flagged UTF-8 that is not, restated with the name's bytes (`raw`) for the reader's
    one refusal sentence. Raised `from None` in that error's handler, so it is the context."""

    _js_name = "ZipNameNotUtf8"
    _js_own = frozenset({"raw", "message", "name"})
    _js_own_methods = frozenset()
    name = "ZipNameNotUtf8"

    def __init__(self, raw=_JS_UNDEFINED, *_):
        _JsError.__init__(self, f"a member name flagged UTF-8 is not UTF-8: {bytes(raw)!r}")
        self.raw = bytes(raw)


DocZipNameNotUtf8.__name__ = "ZipNameNotUtf8"


def _doc_zip_file(source):
    """`ZipFile(source)`, its central-directory errors restated: `BadZipFile`, and (G8 DZ3) the
    `UnicodeDecodeError` of a name flagged UTF-8 that is not."""
    try:
        return _zipfile.ZipFile(source)
    except UnicodeDecodeError as error:
        raise DocZipNameNotUtf8(error.object) from None


# `XmlElement`: read as Python through the row's `plain` members (J105-PT96).
DocXmlElement = _ET.Element


# J105-PT106: the port's `RUN_ON`: the most a member is decoded past a smaller declared size.
_DOC_RUN_ON = 1 << 24
# The port's `PACKED`: what a byte that a decoder takes counts for.
_DOC_PACKED = 3


class _DocCounted:
    """A zip member's decompressor that counts what it gives back, and asks bz2 for no more than `cap`."""

    def __init__(self, inner, cap):
        self.inner, self.cap, self.made = inner, cap, 0

    def decompress(self, data, *most):
        if not most and hasattr(self.inner, "needs_input"):
            most = (self.cap + 1 - self.made,)
        out = self.inner.decompress(data, *most)
        self.made += len(out)
        return out

    def flush(self, *most):
        # `zipfile` takes what zlib still holds this way once the input is used up.
        out = self.inner.flush(*most)
        self.made += len(out)
        return out

    def __getattr__(self, name):
        return getattr(self.inner, name)


def _doc_refuse_overrun(member, counted, name, declared):
    """A stream past both `declared` and the port's ceiling is refused in the port's words. A stream
    `zipfile` stopped inside is read on, up to one byte past the ceiling: deflate's on every CPython,
    bzip2's and lzma's too where `zipfile` bounds them (3.15)."""
    if counted.made <= counted.cap and not counted.eof:
        held = getattr(counted.inner, "unconsumed_tail", b"")
        try:
            counted.decompress(held, counted.cap + 1 - counted.made)
        except (TypeError, EOFError):
            pass  # 3.12's lzma wrapper takes no bound, and gave all it had
    if counted.made > counted.cap:
        raise _zipfile.BadZipFile(
            f"File {name!r} declares {declared} bytes and unpacks to more than {counted.cap}"
        )


def _doc_zip_read(zf, name):
    """`ZipFile.read(name)`, the one call every member read makes; its errors are the row's `raises`.
    Read with a bound, so that a member that unpacks past what it declares is neither held whole nor
    cut to a prefix that passes its CRC (J105-PT106). `zf.doc_unpacked` counts what the streams
    gave, the ceiling for one that failed, and `_DOC_PACKED` for each byte a decoder took."""
    info = zf.getinfo(name)
    cap = max(info.file_size, _DOC_RUN_ON)
    with zf.open(info) as member:
        # What there is of the member: the archive may end before the size it states.
        there = zf.fp.seek(0, 2) - member._orig_compress_start
        taken = max(0, min(info.compress_size, there))
        inner = getattr(member, "_decompressor", None)
        before = getattr(zf, "doc_unpacked", 0) + (0 if inner is None else taken * _DOC_PACKED)
        zf.doc_unpacked = before + _DOC_RUN_ON
        if inner is None:
            data = member.read()
            zf.doc_unpacked = before + taken
            return data
        counted = member._decompressor = _DocCounted(inner, cap)
        try:
            data = member.read(cap)
        except _zipfile.BadZipFile:
            _doc_refuse_overrun(member, counted, name, info.file_size)
            raise
        _doc_refuse_overrun(member, counted, name, info.file_size)
        zf.doc_unpacked = before + counted.made
        return data


class DocZipReader(_JsObject):
    """`ZipReader` (`zipfile.ZipFile` read-only) as a `ZipFile` over the path, which is how the
    hand-written `_zip_kind` / `_open` opened it."""

    _js_name = "ZipReader"
    _js_own = frozenset({"namelist", "infolist", "has", "declaredSize", "read", "close", "methodOf", "unpacked"})
    _js_own_methods = _js_own

    def __init__(self, zf=None, *_):
        object.__setattr__(self, "_zf", zf)
        object.__setattr__(self, "_names", None)

    @staticmethod
    def open(path, *_):
        return DocZipReader(_doc_zip_file(py_join(path)))

    @staticmethod
    def _from(data, path_name=_JS_UNDEFINED, *_):
        return DocZipReader(_doc_zip_file(_io.BytesIO(bytes(data))))

    def namelist(self, *_):
        return list(self._zf.namelist())

    def infolist(self, *_):
        is_dir = _stdlib312().path_is_dir
        return [
            {"filename": info.filename, "fileSize": info.file_size, "isDir": is_dir(info)}
            for info in self._zf.infolist()
        ]

    def has(self, name, *_):
        names = self._names
        if names is None:
            names = frozenset(self._zf.namelist())
            object.__setattr__(self, "_names", names)
        return name in names

    def declaredSize(self, name, *_):
        return self._zf.getinfo(name).file_size

    def read(self, name, *_):
        return _doc_zip_read(self._zf, name)

    def unpacked(self, *_):
        return getattr(self._zf, "doc_unpacked", 0)

    def methodOf(self, name, error, *_):
        """What `read` raised `NotImplementedError` over, the flag's feature in `zipfile`'s words or
        the compression method; undefined for its other errors."""
        if not isinstance(error, NotImplementedError):
            return _JS_UNDEFINED
        said = str(error)
        if said.endswith(("(flag bit 5)", "(flag bit 6)")):
            return said
        return f"compression method {self._zf.getinfo(name).compress_type}"

    def close(self, *_):
        """`ZipFile.close()`: the file the hand-written reader's `with` blocks closed (J96-P)."""
        self._zf.close()


setattr(DocZipReader, "from", DocZipReader._from)
DocZipReader.__name__ = "ZipReader"


def doc_bytes_repr(buf, *_):
    return repr(bytes(buf))


def doc_utf8_scan(buf, final, *_):
    import codecs

    data = bytes(buf)
    decoder = codecs.getincrementaldecoder("utf-8")()
    try:
        decoder.decode(data, final=bool(final))
    except UnicodeDecodeError as error:
        at = error.start
        return {"end": at, "invalidAt": at, "reason": error.reason, "incomplete": False}
    pending = len(decoder.getstate()[0])
    return {"end": len(data) - pending, "invalidAt": -1, "reason": "", "incomplete": pending > 0}


def doc_decode_utf8(buf, *_):
    return bytes(buf).decode("utf-8", "replace")


def doc_utf8_prefix(buf, final, *_):
    """`utf8Scan` and `decodeUtf8` of what it vouched for, as ONE incremental decode (J96-P): the
    hand-written `extract_text` / `_decode_head` decoded exactly so, and kept the text."""
    import codecs

    data = bytes(buf)
    decoder = codecs.getincrementaldecoder("utf-8")()
    try:
        text = decoder.decode(data, final=bool(final))
    except UnicodeDecodeError as error:
        at = error.start
        return {"text": data[:at].decode("utf-8"), "invalidAt": at, "reason": error.reason}
    return {"text": text, "invalidAt": -1, "reason": ""}


def doc_utf8_length(text, *_):
    if type(text) is not str and not isinstance(text, str):
        # The hand-written `page` measured a row with `len(row.encode())`: a row that is not a
        # `str` raised that call's AttributeError (J96-X), not `isascii`'s.
        text.encode()
    return len(text) if text.isascii() else len(text.encode())


def doc_utf8_cut(row, max_bytes, *_):
    return row.encode()[:max_bytes].decode(errors="ignore")


def doc_py_split(text, *_):
    return text.split()


def doc_py_splitlines(text, *_):
    return text.splitlines()


def doc_py_int(text, *_):
    try:
        return int(text)
    except ValueError:
        return None


def doc_py_normalize_encoding(encoding, *_):
    # The TypeScript's rule (re-exported only, never called by compiled code): runs of anything
    # that is not an ASCII letter, digit or `.` collapse to one `_`, none leading or trailing.
    out, punct = [], False
    for ch in encoding.lower():
        if ch in "abcdefghijklmnopqrstuvwxyz0123456789.":
            if punct and out:
                out.append("_")
            out.append(ch)
            punct = False
        else:
            punct = True
    return "".join(out)


def doc_py_codec_module(name, *_):
    return _stdlib312().codec_module(name)


def doc_decode_charset(buf, charset, *_):
    return _docread_module()._decoded_payload(bytes(buf), charset)


class _DocMimeTooMuch(Exception):
    """A message past one of `MIME_LIMITS`: `args[0]` is what it is, for the reader's refusal."""


_doc_mime_classes = None


def _doc_mime():
    """The policy and the parser of `doc_mime_leaves`, made on the first message: `email` is not
    loaded before. The parser counts parts and depth where `email.feedparser` starts a message; the
    policy looks at a header that says what a part is where it is first split off, and parses each
    different one once, where `policy.default` parses it anew at every `get`."""
    global _doc_mime_classes
    if _doc_mime_classes is not None:
        return _doc_mime_classes
    import email.parser
    import email.policy

    class Policy(email.policy.EmailPolicy):
        doc_limits = None
        doc_values = None
        doc_seen = None

        def header_source_parse(self, sourcelines):
            name, value = super().header_source_parse(sourcelines)
            if name.lower() in ("content-type", "content-transfer-encoding"):
                self.doc_check(_re.sub("[\r\n]", "", value).lstrip(" \t"))
            return name, value

        def doc_check(self, value):
            limits = self.doc_limits
            if len(value) > limits["header"]:
                raise _DocMimeTooMuch(
                    f"with a header of {len(value)} characters that says what a part is"
                )
            if value.count("(") > limits["comments"]:
                raise _DocMimeTooMuch(
                    f"with more than {limits['comments']} comments in one header"
                )
            if _re.search("[0-9]{4301}", value):
                raise _DocMimeTooMuch("with a number of more than 4300 digits in a header")
            seen = self.doc_seen
            if value not in seen:
                seen[value] = None
                seen[0] = seen.get(0, 0) + len(value)
                seen[1] = seen.get(1, 0) + value.count(";") + value.count('"')
                if seen[0] > limits["headers"] or seen[1] > limits["marks"]:
                    raise _DocMimeTooMuch(
                        f"with more than {limits['headers']} characters, or {limits['marks']} "
                        "semicolons and quotes, in the headers that say what its parts are"
                    )

        def header_fetch_parse(self, name, value):
            key = (name.lower(), value)
            parsed = self.doc_values.get(key)
            if parsed is None:
                try:
                    parsed = super().header_fetch_parse(name, value)
                except UnicodeError:
                    # A label whose codec refuses to decode (`idna`, `punycode`, `undefined`) is
                    # read as a label with no codec, as `_decoded_payload` reads the same.
                    plain = _re.sub(r"""(\*\s*=\s*"?)[^'";\s]*'""", r"\1x-unknown'", value)
                    parsed = super().header_fetch_parse(name, plain)
                # Only a header that is written again needs its tree, and it is large.
                if hasattr(parsed, "_parse_tree"):
                    parsed._parse_tree = None
                self.doc_values[key] = parsed
            return parsed

    class Parser(email.parser.BytesFeedParser):
        doc_parts = 0
        doc_lines = 0

        def _new_message(self):
            limits = self.policy.doc_limits
            depth = len(self._msgstack) + 1
            self.doc_parts += 1
            if self.doc_parts > limits["parts"]:
                raise _DocMimeTooMuch(f"of more than {limits['parts']} parts")
            if depth > limits["depth"] or depth * self.doc_lines > limits["lines"]:
                raise _DocMimeTooMuch(f"whose parts are nested {depth} deep")
            super()._new_message()

    _doc_mime_classes = Policy, Parser
    return _doc_mime_classes


def _doc_base64_end(text):
    """`text` up to the first padding that ends it: a CPython after 3.14 reads on behind it."""
    if "=" not in text or not text[text.index("=") :].strip("=\r\n"):
        return text
    over = pads = 0
    for run in _re.finditer(r"[A-Za-z0-9+/]+|=", text):
        if run[0] != "=":
            over = (over + len(run[0])) % 4
            pads = 0
        elif over >= 2:
            pads += 1
            if over + pads == 4:
                return text[: run.end()]
    return text


def _doc_mime_payload(part):
    """`get_payload(decode=True)` as CPython 3.12 answers it, whatever runs: 3.11 compares the whole
    `Content-Transfer-Encoding`, not its token. But a base64 body one character over whole groups, so
    cut short, is read up to the cut, where `email` hands back the base64 itself. A run of 40
    characters or less may be a word: as `email`."""
    header = part.get("content-transfer-encoding")
    if header is not None:
        encoding = header.cte
        if str(header).lower() != encoding:
            part.replace_header("content-transfer-encoding", encoding)
        if encoding == "base64" and isinstance(part._payload, str):
            part._payload = _doc_base64_end(part._payload)
    payload = part.get_payload(decode=True)
    if payload and len(payload) % 4 == 1 and _re.fullmatch(rb"[A-Za-z0-9+/]{41,}", payload):
        from email.errors import InvalidBase64LengthDefect

        if any(isinstance(defect, InvalidBase64LengthDefect) for defect in part.defects):
            import binascii

            return binascii.a2b_base64(payload[:-1])
    return payload


def doc_mime_leaves(raw, limits, *_):
    raw = bytes(raw)
    policy, parser = _doc_mime()
    feed = parser(policy=policy(doc_limits=limits, doc_values={}, doc_seen={}))
    feed.doc_lines = raw.count(b"\n") + raw.count(b"\r") - raw.count(b"\r\n")
    if raw and raw[-1:] not in (b"\n", b"\r"):
        feed.doc_lines += 1
    out = []
    try:
        feed.feed(raw)
        for part in feed.close().walk():
            if part.get_content_maintype() == "multipart":
                continue
            leaf = dict(
                maintype=part.get_content_maintype(),
                subtype=part.get_content_subtype(),
                type=part.get_content_type(),
                payload=_doc_mime_payload(part),
                charset=part.get_content_charset(),
            )
            out.append(leaf)
    except _DocMimeTooMuch as error:
        return error.args[0]
    except TypeError as error:
        # Numbered and plain pieces of one parameter have no order: the header cannot be parsed.
        raise IndexError(str(error)) from None
    return out


def doc_parsed_rows(markup, tags, *_):
    return _docread_module()._parsed_rows(markup, tags)


def doc_unescape(text, *_):
    # `html.unescape` over the reader's 4300-digit cap (`_cap_charrefs`), as `unescape` caps it.
    import html

    return html.unescape(_docread_module()._cap_charrefs(text))


def doc_crc32(buf, *_):
    return _zlib.crc32(bytes(buf))


def doc_decode_quoted_printable(data, *_):
    import binascii

    return binascii.a2b_qp(bytes(data))


def doc_a2b_uu(line, *_):
    import binascii

    return binascii.a2b_uu(bytes(line))


def doc_decode_uu(encoded, *_):
    import email.message

    return email.message._decode_uu(bytes(encoded))


# A part whose XML declaration names an East Asian encoding or windows-874 is decoded here, with the
# codecs a mail is decoded with, and parsed as characters: expat reads no multi-byte encoding, and
# CPython before 3.14 has no codec named windows-874. The TypeScript has the same table
# (`XML_CJK_CODECS` in docseams.ts) over the same codecs (`cjkseams.ts`, `bytecodecseams.ts`).
_DOC_XML_DECL = _re.compile(
    rb"<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*([\"'])[A-Za-z0-9._-]*\1"
    rb"(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*([\"'])([A-Za-z][A-Za-z0-9._-]*)\2)?"
    rb"(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*([\"'])(?:yes|no)\4)?[ \t\r\n]*\?>"
)
_DOC_WINDOWS_874_LABELS = frozenset({"windows-874", "dos-874", "iso885911"})


def _doc_second_codec(codec):
    """The two bytes under another codec of CPython."""

    def read(pair):
        return pair.decode(codec), 2

    return read


def _doc_euro_byte(pair):
    """Windows writes the euro sign as the byte 80 where its code page has no other."""
    return ("\u20ac", 1) if pair[0] == 0x80 else None


def _doc_vendor_rows(pair):
    """The rows NEC and IBM added to JIS X 0208, which `cp932` has and `euc_jp` not."""
    if min(pair) < 0xA1 or max(pair) > 0xFE:
        return None
    row, cell = pair[0] - 0xA1, pair[1] - 0xA1
    high = (row >> 1) + (0x81 if row < 62 else 0xC1)
    low = cell + 0x9F if row % 2 else cell + (0x40 if cell < 63 else 0x41)
    return bytes((high, low)).decode("cp932"), 2


#: Label -> the codec, and what reads two bytes that codec has no character for: their text and how
#: many of them it is.
_DOC_CJK_CODECS = {
    label: read
    for labels, read in (
        ("shift-jis sjis x-sjis csshiftjis ms932 windows-31j", ("cp932", None)),
        ("cseucpkdfmtjapanese euc-jp x-euc-jp", ("euc_jp", _doc_vendor_rows)),
        (
            "chinese csgb2312 csiso58gb231280 gb2312 gbk iso-ir-58 x-gbk gb18030",
            ("gb18030", _doc_euro_byte),
        ),
        ("big5 cn-big5 csbig5 x-x-big5", ("cp950", _doc_second_codec("big5hkscs"))),
        ("big5-hkscs", ("big5hkscs", _doc_second_codec("cp950"))),
        # `cp949` is `euc_kr` with the syllables Windows added, under the same label.
        (
            "cseuckr csksc56011987 euc-kr iso-ir-149 korean ks-c-5601-1987 ks-c-5601-1989 "
            "ksc5601 ksc-5601 windows-949",
            ("cp949", None),
        ),
    )
    for label in labels.split()
}


@_functools.cache
def _doc_second_reader(codec, second):
    """The name of the error handler that asks `second`; it keeps nothing of one document."""

    def miss(error):
        pair = error.object[error.start : error.start + 2]
        try:
            found = second(pair) if len(pair) == 2 else None
        except UnicodeDecodeError:
            found = None
        if found is None:
            raise error
        return found[0], error.start + found[1]

    name = f"bantamkit.{codec}"
    _codecs.register_error(name, miss)
    return name


def _doc_decode_cjk(data, codec, second):
    text = data.decode(codec, "strict" if second is None else _doc_second_reader(codec, second))
    # Four bytes that are no character, which `cp932` maps to a control or its private use area.
    if codec == "cp932" and any(ch in text for ch in "\x80\uf8f0\uf8f1\uf8f2\uf8f3"):
        raise UnicodeDecodeError(codec, data, 0, 1, "no character for this byte")
    return text


@_functools.lru_cache(maxsize=1)
def _doc_windows_874_table():
    import encodings.cp874

    table = encodings.cp874.decoding_table
    return "".join(
        chr(i) if 0x80 <= i < 0xA0 and table[i] == "\ufffe" else table[i] for i in range(256)
    )


#: The names expat reads a document in itself (compared without case, as written).
_DOC_EXPAT_NAMES = frozenset({"utf-8", "us-ascii", "iso-8859-1", "utf-16", "utf-16le", "utf-16be"})


def _doc_xml_as_port_reads(data):
    """The characters of `data` when its declaration names an encoding expat does not read itself,
    decoded as the port decodes them; `None` when expat reads it (no declaration, a UTF-16 byte
    order, or one of expat's own names).

    J103-AY (#316, J103-AR M3): pyexpat's unknown-encoding handler answered any other name, from
    the running CPython's registry (3.13 and 3.14 know names 3.12 does not), and it raised
    `ValueError("multi-byte encodings are not supported")` or `LookupError` out of `extract`.
    Now, after the labels above, the frozen 3.12 registry (`stdlib312.codec_module`, what the
    port's `pyCodecModule` reads) names the codec: UTF-8 under any of its names is strict UTF-8, a
    byte map expat accepts (`XML_EXPAT_CODECS`, generated) is read through its map, and every other
    name is `DocXmlEncodingError`, which the reader words as one refusal."""
    body = data[3:] if data[:3] == b"\xef\xbb\xbf" else data
    if body[:2] in (b"\xff\xfe", b"\xfe\xff", b"<\x00", b"\x00<"):
        return None
    if not body.startswith(b"<?xml"):
        return None
    # The whole declaration, however long (J105-PT106): the pattern is anchored and ends at `?>`.
    match = _DOC_XML_DECL.match(body)
    if match is None or match.group(3) is None:
        return None
    declared = match.group(3).decode("ascii").lower()
    if declared in _DOC_EXPAT_NAMES:
        return None
    name = declared.replace("_", "-")
    try:
        if name in _DOC_CJK_CODECS:
            return _doc_decode_cjk(body, *_DOC_CJK_CODECS[name])
        if name in _DOC_WINDOWS_874_LABELS:
            import codecs

            return codecs.charmap_decode(body, "strict", _doc_windows_874_table())[0]
        module = _stdlib312().codec_module(declared)
        if module in ("utf_8", "utf_8_sig"):
            return body.decode("utf-8")
        table = _doc_expat_table(module)
        if table is None:
            raise DocXmlEncodingError(f"unknown encoding: {declared}")
        # A byte map pyexpat would build itself from the same codec: let it, so expat converts the
        # document as it always did (its 1,024-byte default-handler chunks, J103-A4 U6 (e), stay;
        # the port sets `converted`). Only a name the running CPython resolves elsewhere, or not
        # at all, is decoded here through the 3.12 map (J103-AY).
        try:
            if _codecs.lookup(declared).name == _codecs.lookup(module).name:
                return None
        except LookupError:
            pass
        # `charmap_decode` over the 256-character map: one C pass (J103-AY perf; `str.translate`
        # of the Latin-1 text through a dict took twice the time of the whole read before).
        text = _codecs.charmap_decode(body, "strict", table)[0]
        if "\ufffd" in text:
            raise UnicodeDecodeError(module, body, 0, 1, "no character for this byte")
        return text
    except UnicodeDecodeError:
        raise DocXmlParseError("not well-formed (invalid token)") from None


@_functools.cache
def _doc_expat_table(module):
    """The 256-character map of a module pyexpat reads a document in, byte `i` at index `i` (a
    `charmap_decode` table: U+FFFD where the byte has no character); `None` for any other module
    (or none)."""
    from .charsets import SINGLE_BYTE_TABLES, XML_EXPAT_CODECS

    if module is None or module not in XML_EXPAT_CODECS:
        return None
    row = SINGLE_BYTE_TABLES[module]
    return (row.get("low") or "".join(map(chr, range(128)))) + row["high"]


# L8 (J105-PT72): CPython 3.11 / 3.12 on Ubuntu refuse `version="2.0"`, `""` and `"1"`; the ruled
# answer (G8 DX7) is to read them, so expat is handed `1.0` where the declaration says anything that
# is not `1.<digits>`. Only the version's value changes: the rest of the declaration is expat's to
# judge, and only a column of line 1 can move, which no refusal sentence carries.
_DOC_XML_VERSION = _re.compile(
    "<\\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*([\"'])(?!1\\.[0-9]+\\1)([A-Za-z0-9._-]*)\\1"
    "(?=[ \t\r\n]|\\?>)"
)


def _doc_xml_any_version(document):
    if isinstance(document, str):
        found = _DOC_XML_VERSION.match(document)
        return document if found is None else document[: found.start(2)] + "1.0" + document[found.end(2) :]
    lead = document[:2]
    codec, unit, mark = "latin-1", 1, 3 if document[:3] == b"\xef\xbb\xbf" else 0
    if lead in (b"\xff\xfe", b"<\x00"):
        codec, unit, mark = "utf-16-le", 2, 2 if lead == b"\xff\xfe" else 0
    elif lead in (b"\xfe\xff", b"\x00<"):
        codec, unit, mark = "utf-16-be", 2, 2 if lead == b"\xfe\xff" else 0
    if document[mark : mark + 5 * unit] != "<?xml".encode(codec):
        return document
    close = "?>".encode(codec)
    end = document.find(close, mark)
    declaration = document[mark:] if end < 0 else document[mark : end + len(close)]
    found = _DOC_XML_VERSION.match(declaration.decode(codec, "replace"))
    if found is None:
        return document
    start, end = mark + unit * found.start(2), mark + unit * found.end(2)
    return document[:start] + "1.0".encode(codec) + document[end:]


def doc_parse_xml(data, *_):
    data = bytes(data)
    text = _doc_xml_as_port_reads(data)
    # UTF-16 by its first bytes is UTF-16 whatever it declares, as the port reads it: expat believes
    # the declaration, and pyexpat raises a codec's own error for a name neither of them reads. A
    # byte order mark still decides over the order given here.
    order = {b"\xff\xfe": "utf-16le", b"<\x00": "utf-16le", b"\xfe\xff": "utf-16be", b"\x00<": "utf-16be"}
    parser = _ET.XMLParser(encoding=order.get(data[:2]))
    return _ET.fromstring(_doc_xml_any_version(data if text is None else text), parser)


def doc_count_bytes(data, piece, *_):
    return bytes(data).count(piece.encode("latin-1"))


def doc_norm_join(base, target, *_):
    import posixpath

    return posixpath.normpath(posixpath.join(base, target))


def _node_posix_normalize_string(path, allow_above_root):
    """Node's `normalizeString` (lib/path.js) for `/`, statement for statement."""
    res = ""
    last_segment_length = 0
    last_slash = -1
    dots = 0
    code = ""
    for i in range(len(path) + 1):
        if i < len(path):
            code = path[i]
        elif code == "/":
            break
        else:
            code = "/"
        if code == "/":
            if last_slash == i - 1 or dots == 1:
                pass
            elif dots == 2:
                if len(res) < 2 or last_segment_length != 2 or res[-1] != "." or res[-2] != ".":
                    if len(res) > 2:
                        last_slash_index = res.rfind("/")
                        if last_slash_index == -1:
                            res = ""
                            last_segment_length = 0
                        else:
                            res = res[:last_slash_index]
                            last_segment_length = len(res) - 1 - res.rfind("/")
                        last_slash = i
                        dots = 0
                        continue
                    if len(res) != 0:
                        res = ""
                        last_segment_length = 0
                        last_slash = i
                        dots = 0
                        continue
                if allow_above_root:
                    res += "/.." if len(res) > 0 else ".."
                    last_segment_length = 2
            else:
                segment = path[last_slash + 1:i]
                res = f"{res}/{segment}" if len(res) > 0 else segment
                last_segment_length = i - last_slash - 1
            last_slash = i
            dots = 0
        elif code == "." and dots != -1:
            dots += 1
        else:
            dots = -1
    return res


def _node_posix_normalize(path):
    """Node's `path.posix.normalize`."""
    if path == "":
        return "."
    absolute = path[0] == "/"
    trailing = path[-1] == "/"
    path = _node_posix_normalize_string(path, not absolute)
    if path == "":
        return "/" if absolute else ("./" if trailing else ".")
    if trailing:
        path += "/"
    return "/" + path if absolute else path


def _node_posix_dirname(path):
    """Node's `path.posix.dirname`."""
    if path == "":
        return "."
    has_root = path[0] == "/"
    end = -1
    matched_slash = True
    for i in range(len(path) - 1, 0, -1):
        if path[i] == "/":
            if not matched_slash:
                end = i
                break
        else:
            matched_slash = False
    if end == -1:
        return "/" if has_root else "."
    if has_root and end == 1:
        return "//"
    return path[:end]


def _node_posix_basename(path):
    """Node's `path.posix.basename` (no suffix)."""
    start = 0
    end = -1
    matched_slash = True
    for i in range(len(path) - 1, -1, -1):
        if path[i] == "/":
            if not matched_slash:
                start = i + 1
                break
        elif end == -1:
            matched_slash = False
            end = i + 1
    return "" if end == -1 else path[start:end]


def _node_posix_join(*parts):
    """Node's `path.posix.join`."""
    joined = "/".join(part for part in parts if part)
    return "." if joined == "" else _node_posix_normalize(joined)


def doc_rels_member_of(member, *_):
    # One member-path rule on both runtimes: `docseams.ts`'s `posix.join(posix.dirname(m), '_rels',
    # posix.basename(m) + '.rels')`, Node's path functions (ported above). G8 ruled the `.` / `..`
    # segments "Node" on 2026-12-10 (J98-2); J103-A4 (J102-A U6 (d)) extends it to a doubled `/`
    # and a trailing `/`, where `posixpath.join` answered until then (`xl//worksheets/sheet1.xml`:
    # `xl//worksheets/_rels/sheet1.xml.rels`; `xl/worksheets/sheet1.xml/`:
    # `xl/worksheets/sheet1.xml/_rels/.rels`).
    return _node_posix_join(
        _node_posix_dirname(member), "_rels", _node_posix_basename(member) + ".rels"
    )


def doc_posix_dirname(member, *_):
    # J103-A4 (J102-A U6 (d)): Node's `posix.dirname`, the one member-path rule `doc_rels_member_of`
    # follows; `posixpath.dirname` until then (apart for a trailing or a doubled `/`).
    return _node_posix_dirname(member)


def doc_file_size(path, *_):
    return _os.stat(py_join(path)).st_size


def doc_stat_path(path, *_):
    library = _stdlib312()
    target = _pathlib.Path(path)
    is_dir = library.path_is_dir(target)
    exists = library.path_exists(target)
    is_other = exists and not is_dir and not target.is_file()
    return {"exists": exists, "isDir": is_dir, "isOther": is_other, "size": 0}


def doc_read_prefix(path, n, *_):
    with open(py_join(path), "rb") as handle:
        return handle.read(n)


def doc_is_os_error(error, *_):
    return isinstance(error, OSError)


def _doc_damaged_classes():
    """`zipfile`'s, `zlib`'s and, where this Python has it, `lzma`'s own errors."""
    try:
        import lzma
    except ImportError:
        return (_zipfile.BadZipFile, _zlib.error)
    return (_zipfile.BadZipFile, _zlib.error, lzma.LZMAError)


def doc_is_damaged_member(error, *_):
    # `bz2` has no class of its own; its sentence tells it from a refusal of the file system.
    broken_bzip2 = type(error) is OSError and str(error) == "Invalid data stream"
    return broken_bzip2 or isinstance(error, _doc_damaged_classes())


def doc_is_mime_header_unparsable(error, *_):
    # J103-A4 (J102-A U6 (c)): the `IndexError` `email`'s header parser lets out of
    # `doc_mime_leaves` (an empty RFC 2231 value, a parameter name ending `*` with nothing after it),
    # which `extractMhtml` restates as the reader's refusal.
    return isinstance(error, IndexError)


def doc_is_unreadable_optional(error, *_):
    # J103-AY (J103-AR M3): `DocXmlEncodingError` (a `LookupError`) too, as the port's list has it.
    return isinstance(
        error,
        (
            _ET.ParseError,
            DocXmlEncodingError,
            KeyError,
            OSError,
            RuntimeError,
            *_doc_damaged_classes(),
        ),
    )


def doc_error_message(error, *_):
    return str(error)


def doc_read_by_module(path, kind, *_):
    # As the hand-written `_EXTRACTORS` dispatched (J96-X): `extract_textutil` by its name at call
    # time, over a `Path`.
    docread = _docread_module()
    if kind in ("doc", "rtf"):
        # The generated `extract` reads a generated `Document`, and `extract_textutil` answers this
        # module's own (J105-PT106): one is rebuilt as the other.
        got = docread.extract_textutil(docread.Path(path), kind)
        g = docread._g
        parts = [
            g.Part(
                p.name,
                p.index,
                list(p.rows),
                [g.Omission(o.subject, o.count, o.size, list(o.where), o.what, list(o.facts)) for o in p.omissions],
            )
            for p in got.parts
        ]
        omissions = [g.Omission(o.subject, o.count, o.size, list(o.where), o.what, list(o.facts)) for o in got.omissions]
        return g.Document(got.kind, parts, omissions)
    return None


def doc_pdf_read(path, *_):
    # J105-PT71: `docpdfseams.ts` `readPdfFile`. The reader and the arm load here, on the first PDF.
    from . import docpdf as arm
    from . import pdflex

    try:
        with open(py_join(path), "rb") as handle:
            raw = handle.read()
        return arm.pdf_parts(raw)
    except pdflex.PdfLexError as error:
        return arm.pdf_refused(error.message)
    except _JsRangeError as error:
        # A number of the file that `int()` has no answer for, in CPython's words and class.
        kind = "OverflowError" if "infinity" in error.message else "ValueError"
        return arm.pdf_broke(kind, error.message)
    except Exception as error:  # noqa: BLE001 - the type is named in the refusal, not swallowed
        return arm.pdf_broke(type(error).__name__, str(error))


def doc_run_textutil(exe, args, timeoutSeconds, *_):
    import subprocess

    try:
        done = subprocess.run(  # argument list, no shell
            [exe, *args], capture_output=True, timeout=timeoutSeconds, check=False
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return {"status": 0, "stdout": b"", "stderr": b"", "failed": str(exc)}
    return {"status": done.returncode, "stdout": done.stdout, "stderr": done.stderr, "failed": ""}


def __getattr__(name):
    if name == "_PARSE_JSON_DEPTH":
        # #316 J103-AX: the name the adapter module's readers held the depth under, now the
        # generated `jsondepth` module's `PARSE_JSON_DEPTH` (read by tests of the adapter module).
        value = _parse_json_depth()
    elif name in ("PostingTable", "RowTable", "project_runs"):
        # The search package, compiled beside these modules (`_generated/octopick/`), as it is.
        # Looked up when a module imports one of its names: a process that uses none loads none.
        from . import octopick

        value = getattr(octopick, name)
    else:
        value = None
    if value is not None:
        globals()[name] = value
        return value
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


class CountsView(_JsObject):
    """queries.ts's cached row view, declared for its `scan` method only (retrieval's `bm25Rows`).
    J89-5a compiles the class itself (`_generated/queries.py`); this stub is never built: the
    queries shim answers dicts, which the retrieval shim hands over as Maps."""

    _js_name = "CountsView"
    _js_own = frozenset({"scan"})
    _js_own_methods = frozenset({"scan"})

    def __init__(self, *_):
        raise TypeError("crabpot: a CountsView is never built in Python")

    def scan(self, *_):  # pragma: no cover - never constructed
        raise TypeError("crabpot: a CountsView is never built in Python")


# ---------------------------------------------------------------- J89-4a (#316 G3 U2): store


def homedir(*_):
    """`os.homedir()` where store.ts calls it: `str(Path.home())`, what store.py passes in each of
    those places (the hot index, the cold index, the usage ledger)."""
    return str(_pathlib.Path.home())


# #316 F15: the words and digits of these patterns are UCD 15.0's on every interpreter, the table
# Node reads (`unicodetables.ts`). CPython 3.12's own `\w` and `\d` are that table, and no version
# moves an ASCII character, so the table's classes are built only for another interpreter's
# non-ASCII text.
_UCD_15 = _unicodedata.unidata_version == "15.0.0"


def _ucd15_in(ranges, cp):
    """Whether `cp` is in `[first, last, ...]`: `inRanges` (pyunicode.ts) at C speed."""
    at = _bisect.bisect_left(ranges, cp)
    return at < len(ranges) and (at % 2 == 1 or ranges[at] == cp)


@_functools.lru_cache(maxsize=4096)
def _ucd15_category(ch):
    """What `py_wordchar` and `py_mark` ask of a category, from the table Node reads."""
    from . import pyunicode, unicodetables

    cp = ord(ch)
    if _ucd15_in(unicodetables.LETTERS, cp) or _ucd15_in(unicodetables.NUMBERS, cp):
        return "L"
    if _ucd15_in(unicodetables.MARKS, cp):
        return "Mn"
    return "Me" if _ucd15_in(pyunicode._ENCLOSING, cp) else "Cn"


_category = _unicodedata.category if _UCD_15 else _ucd15_category

# U+1E030..U+1E06D, the only characters of Unicode 15.0 that an older table (CPython 3.11) does not
# fold: each one's `normalize("NFKC", ch).lower()` on CPython 3.12.
_UCD15_FOLDED = (
    "\u0430\u0431\u0432\u0433\u0434\u0435\u0436\u0437\u0438\u043a\u043b\u043c\u043e"
    "\u043f\u0440\u0441\u0442\u0443\u0444\u0445\u0446\u0447\u0448\u044b\u044d\u044e"
    "\ua689\u04d9\u0456\u0458\u04e9\u04af\u04cf\u0430\u0431\u0432\u0433\u0434\u0435"
    "\u0436\u0437\u0438\u043a\u043b\u043e\u043f\u0441\u0443\u0444\u0445\u0446\u0447"
    "\u0448\u044a\u044b\u0491\u0456\u0455\u045f\u04ab\ua651\u04b1"
)


@_functools.cache
def _ucd15_rare():
    """Finds what `RARE` (pysem.ts) finds: characters outside a few ranges Unicode 15.0 has whole."""
    return _re.compile(
        r"[^\u0000-\u0377\u03a3-\u052f\u0600-\u070d\u0898-\u0983\u0e01-\u0e3a\u0e3f-\u0e5b"
        r"\u2000-\u2064\u2100-\u218b\u2190-\u2426\u2460-\u2b73\u3041-\u3096\u3099-\u30ff"
        r"\u3220-\ua48c\uac00-\ud7a3\uff01-\uffbe\U0001f300-\U0001f6d7"
        r"\U0001f900-\U0001fa53]"
    ).findall


@_functools.lru_cache(maxsize=4096)
def _ucd15_newer(ch):
    from . import pyunicode, unicodetables

    if _unicodedata.category(ch)[0] == "C" or _ucd15_category(ch) != "Cn":
        return False
    cp = ord(ch)
    return not (_ucd15_in(pyunicode._OTHERS, cp) or _ucd15_in(unicodetables.CONNECTORS, cp))


def _ucd15_nfkc_lower(text):
    """CPython 3.12's `normalize("NFKC", text).lower()` where the interpreter's table is another: a
    newer character stays as it is, and the text on its two sides is folded apart."""
    rare = set(_ucd15_rare()(text))
    if rare:
        if _unicodedata.unidata_version < "15":
            text = text.translate({0x1E030 + i: c for i, c in enumerate(_UCD15_FOLDED)})
        newer = "".join(ch for ch in rare if _ucd15_newer(ch))
        if newer:
            pieces = _re.split(f"([{newer}]+)", text)
            pieces[::2] = [str.lower(_unicodedata.normalize("NFKC", p)) for p in pieces[::2]]
            return "".join(pieces)
    return str.lower(_unicodedata.normalize("NFKC", text))


_REPR_CHAR = _re.compile(r"\\\\|\\u[0-9a-f]{4}|\\U[0-9a-f]{8}|[^\x00-\x7f]")


@_functools.lru_cache(maxsize=4096)
def _ucd15_repr_char(held):
    from .pyunicode import is_graphic

    if held == "\\\\":
        return held
    ch = chr(int(held[2:], 16)) if held[0] == "\\" else held
    if is_graphic(ord(ch)) and not ch.isspace():
        return ch
    return ch.encode("ascii", "backslashreplace").decode("ascii")


def _ucd15_repr(text):
    """A `repr()` with the characters `pyRepr` (pysem.ts) writes raw and escapes: UCD 15.0's
    `str.isprintable()`, CPython 3.12's own answer. No `\\xNN` moves: Latin-1 is as old as Unicode."""
    if _UCD_15 or (text.isascii() and "\\" not in text):
        return text
    return _REPR_CHAR.sub(lambda found: _ucd15_repr_char(found[0]), text)


@_functools.cache
def _ucd15_class(digits):
    r"""`\d` (or `\w`) of UCD 15.0 as a class; `(?-i:...)`, for CPython never folds a category."""
    from .unicodetables import DIGITS, LETTERS, NUMBERS

    flat = list(DIGITS) if digits else [*LETTERS, *NUMBERS, 0x5F, 0x5F]
    pairs = zip(flat[::2], flat[1::2], strict=True)
    return "(?-i:[" + "".join(f"\\U{int(a):08x}-\\U{int(b):08x}" for a, b in pairs) + "])"


@_functools.cache
def _ucd15_compiled(pattern, flags, table):
    r"""`pattern` with `\<` / `\>` a boundary before / after a word character, and `\d` a digit."""
    if not table:
        return _re.compile(pattern.replace(r"\<", r"\b").replace(r"\>", r"\b"), flags)
    word = _ucd15_class(False)
    pattern = pattern.replace(r"\<", f"(?<!{word})").replace(r"\>", f"(?!{word})")
    return _re.compile(pattern.replace(r"\d", _ucd15_class(True)), flags)


def _ucd15(pattern, text, flags=0):
    """The compiled `pattern` for `text`."""
    return _ucd15_compiled(pattern, flags, not (_UCD_15 or text.isascii()))


_WORD_SEARCH = {}


def py_search_word(alternatives, text, *_):
    """`pySearchWord` (runtime-ts/src/pysem.ts): group 1 of
    `re.compile(r'\\b(' + alternatives + r')\\b', re.IGNORECASE).search(text)`, or `null`, which it
    ports (store.py's `_DONE_WORD_RE`). `alternatives` is what `pyCaseless` accepts."""
    pattern = _WORD_SEARCH.get(alternatives)
    if pattern is None:
        if not isinstance(alternatives, str) or not _re.fullmatch(r"[A-Za-z|?]*", alternatives):
            raise _JsError(
                'pyCaseless: only ASCII letters, "|" and "?" are supported: '
                + _json.dumps(alternatives, ensure_ascii=False)
            )
        pattern = r"\<(" + alternatives + r")\>"
        _WORD_SEARCH[alternatives] = pattern
    if not isinstance(text, str):
        raise TypeError("crabpot: pySearchWord of anything but a string is outside the subset")
    m = _ucd15(pattern, text, _re.IGNORECASE).search(text)
    return None if m is None else m.group(1)


def buffer_byte_length(value, encoding=_JS_UNDEFINED, *_):
    """`Buffer.byteLength(string, 'utf8')`: the length `Buffer.from(string, 'utf8')` has, a lone
    surrogate counted as U+FFFD's three bytes (as `surrogatepass` counts it too)."""
    if not isinstance(value, str) or encoding not in (_JS_UNDEFINED, "utf8", "utf-8"):
        raise TypeError(
            "crabpot: Buffer.byteLength of anything but a string as utf8 is outside the subset"
        )
    if value.isascii():
        return len(value)
    return len(value.encode("utf-8", "surrogatepass"))


class _JsReadMap(_JsMap):
    """A read-only `Map` over a Python dict with string keys, without copying it: what the index
    adapters answer where the TypeScript answers a Map the index holds (`names()`, `segments()`,
    `skipped`). Writing to it is outside the subset."""

    __slots__ = ()

    def __init__(self, data):
        # J90-P: a dict with string keys is already a Map's entries (each key its own tag).
        object.__setattr__(self, "_entries", data)
        object.__setattr__(self, "_keys", None)

    def set(self, key, value):
        raise TypeError("crabpot: writing a Map an index adapter answered is outside the subset")

    def delete(self, key):
        raise TypeError("crabpot: writing a Map an index adapter answered is outside the subset")


def _factcodec():
    # J89-4b: inside the bantamkit package the store reads and writes through
    # `bantamkit.memory.factcodec` (the compiled codec over Python values, its cache, and since
    # J103-B1 / owner ruling R5 no PyYAML fallback; the `!!set` hold went in J103-B5, ruling Q4);
    # outside it (crabpot's own tests) the compiled codec alone. Imported late: factcodec imports
    # the store.
    try:
        from ..memory import factcodec as codec
    except ImportError:
        return None
    return codec


def skip_well_formed(text, replace, *_):
    """`skipWellFormed` (factseams.ts), `wellFormed`'s answer. J94-4P: a `str` holding no code
    point in U+D800..U+DFFF (the strict UTF-8 encode) is answered as it is: its UTF-16 units hold
    surrogates only in the pairs of its astral characters, so the lone-surrogate pattern matches
    nothing and the compiled `replace` answers the same string. Elsewhere `replace`."""
    if type(text) is str:
        try:
            text.encode("utf-8")
        except UnicodeEncodeError:
            pass
        else:
            return text
    return replace(text)


def store_fact_text(fact, write, *_):
    """`storeFactText` (factseams.ts), `formatFact`'s answer: in bantamkit,
    `factcodec.held_fact_text` -- the compiled codec over the Python values the fact stands for (an
    opaque value's own object), so the bytes are `fact_text`'s (J89-4b), and a value the codec
    refuses raises its sentence, as Node's does (J103-B1, owner ruling R5: no `yaml.safe_dump`
    fallback); elsewhere `write`, the codec."""
    codec = _factcodec()
    if codec is None:
        return write(fact)
    return codec.held_fact_text(fact)


def store_frontmatter(front, read, *_):
    """`storeFrontmatter` (factseams.ts), `parseFrontmatter`'s answer: in bantamkit,
    `factcodec.held_frontmatter` -- what `load_frontmatter` reads (the compiled codec, cached, in
    the codec's shape; J89-4b). Since J103-B1 (owner ruling R5) a frontmatter the codec refuses
    raises its `FactParseError`, as Node's does. Elsewhere `read`, the codec."""
    codec = _factcodec()
    if codec is None:
        return read(front)
    return codec.held_frontmatter(front)


def as_py_os_error(error, fallback_path=_JS_UNDEFINED, fallback_dest=_JS_UNDEFINED, *_):
    """`asPyOSError` (runtime-ts/src/memory/pyfs.ts): what CPython would have raised. Every fs
    adapter raises CPython's own `OSError`, which is answered as it is (a `filename` it lacks taken
    from the fallback, as the port takes it); anything else is re-raised."""
    if not isinstance(error, OSError):
        raise error
    if error.filename is None and isinstance(fallback_path, str):
        error.filename = fallback_path
        if error.filename2 is None and isinstance(fallback_dest, str):
            error.filename2 = fallback_dest
    return error


def matches_md(name, *_):
    """`matchesMd` (pyfs.ts): `fnmatch.fnmatch(name, '*.md')`, which it ports."""
    return _fnmatch.fnmatch(name, "*.md")


def _js_inspect_str(text):
    # `util.inspect` of a string, as Node's ERR_INVALID_ARG_VALUE message quotes the path: single
    # quotes, double when the text holds a `'` and no `"`, a backtick when it holds both and no
    # backtick; the quote, the backslash and C0 controls / DEL escaped (`\n`, `\x00`).
    quote = "'"
    if "'" in text:
        if '"' not in text:
            quote = '"'
        elif "`" not in text and "${" not in text:
            quote = "`"
    named = {"\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r", "\\": "\\\\"}
    out = []
    for c in text:
        if c == quote:
            out.append("\\" + c)
        elif c in named:
            out.append(named[c])
        elif ord(c) < 0x20 or ord(c) == 0x7F:
            out.append(f"\\x{ord(c):02X}")
        else:
            out.append(c)
    return quote + "".join(out) + quote


def _js_received(value):
    # Node's `ERR_INVALID_ARG_VALUE` (lib/internal/errors.js): the inspected value, cut to its
    # first 128 UTF-16 code units and `...` when it is longer.
    inspected = _js_inspect_str(value)
    units = inspected.encode("utf-16-le", "surrogatepass")
    if len(units) > 256:
        return units[:256].decode("utf-16-le", "surrogatepass") + "..."
    return inspected


def _store_path(path, what):
    """J89-4b: a path as `pyfs.ts` hands it to Node's fs, for the store's file calls. The G2 path
    policy (`_node_path`): a lone surrogate CPython cannot encode is the U+FFFD Node's UTF-8
    encoding writes, and a POSIX surrogateescape code point is the real byte it stands for. A NUL
    is what `asPyOSError` makes of Node's `ERR_INVALID_ARG_VALUE` TypeError: an `OSError` with
    errno 0 and strerror `ERR_INVALID_ARG_VALUE: <Node's message>` (its `code` reads as
    undefined, which no store decision tests for), naming the path."""
    if not isinstance(path, str):
        raise TypeError(f"crabpot: {what} of anything but a string path is outside the subset")
    if "\0" in path:
        raise OSError(
            0,
            "ERR_INVALID_ARG_VALUE: The argument 'path' must be a string, Uint8Array, or URL "
            "without null bytes. Received " + _js_received(path),
            path,
        )
    return _os_text(path)


def _lexists_path(path):
    # `pyLexists` swallows every failure (`lstatSync` in a bare try), a NUL included.
    if not isinstance(path, str):
        raise TypeError("crabpot: pyLexists of anything but a string path is outside the subset")
    return None if "\0" in path else _os_text(path)


def py_lexists(path, *_):
    """`pyLexists` (pyfs.ts): `os.path.lexists`, which it ports, of the path as Node's fs receives
    it (`_store_path`); a NUL answers false, as the port's bare catch does."""
    path = _lexists_path(path)
    return False if path is None else _os.path.lexists(path)


def py_mkdir_parents(path, *_):
    """`pyMkdirParents` (pyfs.ts): `Path.mkdir(parents=True, exist_ok=True)` (`_store_path`)."""
    _pathlib.Path(_store_path(path, "pyMkdirParents")).mkdir(parents=True, exist_ok=True)
    return _JS_UNDEFINED


def py_mtime_date(path, *_):
    """`pyMtimeDate` (pyfs.ts): `date.fromtimestamp(Path(path).stat().st_mtime).isoformat()`."""
    # Local time, as the reference's `date.fromtimestamp` (and `date.today()`) is.
    mtime = _pathlib.Path(_store_path(path, "pyMtimeDate")).stat().st_mtime
    return _datetime.date.fromtimestamp(mtime).isoformat()  # noqa: DTZ012


def py_parents(path, *_):
    """`pyParents` (pyfs.ts): `PurePath.parents`, as strings."""
    return [str(p) for p in _pathlib.PurePath(path).parents]


class PyUnicodeDecodeError(_JsError):
    """`PyUnicodeDecodeError` (pyfs.ts): CPython's `UnicodeDecodeError` as a JS Error, its message
    `str()` of the one CPython raised."""

    _js_name = "PyUnicodeDecodeError"
    name = "UnicodeDecodeError"


def py_read_text(path, *_):
    """`pyReadText` (pyfs.ts): `Path.read_text(encoding='utf-8')`, which it ports; a decode failure
    is `PyUnicodeDecodeError` with CPython's message. J90-P7B: a POSIX path `PurePath` leaves as it
    is (`_pure_as_is`) is opened as `read_text` opens it, `io.open(path, encoding='utf-8')`, without
    building the `Path`."""
    try:
        path = _store_path(path, "pyReadText")
        if _pure_as_is(path):
            # `io.open`, as `Path.open` calls it: a spy on `builtins.open` sees no more than before.
            with _io.open(path, encoding="utf-8") as handle:  # noqa: UP020
                return handle.read()
        return _pathlib.Path(path).read_text(encoding="utf-8")
    except UnicodeDecodeError as error:
        wrapped = PyUnicodeDecodeError(str(error))
        # J93-4: the CPython error itself, so a Python surface over a generated module can raise
        # the class its callers catch (`bantamkit.shiftwork`).
        wrapped.python_error = error
        raise wrapped from None


def _pure_as_is(path):
    """`str(PurePath(path)) == path`, by a sufficient test (J90-P7B): POSIX, not empty, and no part
    `PurePosixPath` rewrites (a doubled `/`, a `.` part, a trailing `/`). Any other path is False,
    and goes through `Path`."""
    return (
        _os.name != "nt"
        and path != ""
        and path != "."
        and path[-1] != "/"
        and "//" not in path
        and "/./" not in path
        and not path.startswith("./")
        and not path.endswith("/.")
    )


def py_replace(source, target, *_):
    """`pyReplace` (pyfs.ts): `os.replace`, which it ports, through `_replace`."""
    _replace(_store_path(source, "pyReplace"), _store_path(target, "pyReplace"))
    return _JS_UNDEFINED


def py_scandir_names(directory, *_):
    """`pyScandirNames` (pyfs.ts): `os.scandir(directory)` reduced to names, in its order."""
    with _os.scandir(_store_path(directory, "pyScandirNames")) as entries:
        return [entry.name for entry in entries]


def py_scandir_probe(directory, *_):
    """`pyScandirProbe` (pyfs.ts): `with os.scandir(directory): pass`."""
    with _os.scandir(_store_path(directory, "pyScandirProbe")):
        pass
    return _JS_UNDEFINED


def py_suffix(path, *_):
    """`pySuffix` (pyfs.ts): `PurePath.suffix` — 3.12's, where `'a.'` has none
    (`stdlib312.path_suffix`)."""
    return _stdlib312().path_suffix(path)


def py_unlink(path, *_):
    """`pyUnlink` (pyfs.ts): `Path.unlink()`."""
    _pathlib.Path(_store_path(path, "pyUnlink")).unlink()
    return _JS_UNDEFINED


def py_write_text(path, text, *_):
    """`pyWriteText` (pyfs.ts): `Path.write_text(text, encoding='utf-8', newline='\\n')`."""
    _pathlib.Path(_store_path(path, "pyWriteText")).write_text(text, encoding="utf-8", newline="\n")
    return _JS_UNDEFINED


def py_os_error_text(error, *_):
    """`pyOSErrorText` (pyfs.ts, J89-4b): `str(e)` of the CPython `OSError`, which `PyOSError` ports
    and whose `message` the port's constructor builds as `OSError.__str__` does."""
    if not isinstance(error, OSError):
        raise TypeError("crabpot: pyOSErrorText of anything but an OSError is outside the subset")
    return str(error)


def py_os_error_strerror(error, *_):
    """`pyOSErrorStrerror` (pyfs.ts, J89-4b): the CPython `OSError`'s `strerror`, as the reference's
    f-string prints it (an `OSError` built without one prints `None`; a port's always has one)."""
    if not isinstance(error, OSError):
        raise TypeError("crabpot: pyOSErrorStrerror of anything but an OSError is outside the subset")
    return str(error.strerror)


def sorted_path_names(names, *_):
    """`sortedPathNames` (pyfs.ts): `sorted(directory / name for name in names)` reduced to the
    names: stable, by `os.path.normcase` of each, by code point."""
    return sorted(names, key=_os.path.normcase)


def sorted_path_parts(paths, *_):
    """`sortedPathParts` (pyfs.ts): `sorted` of nested paths, each a list of its components."""
    normcase = _os.path.normcase
    return sorted(paths, key=lambda parts: [normcase(part) for part in parts])


# ---------------------------------------------------------------- J89-5a (#316 G3 U3): queries


class PyJSONDecodeError(_JsError):
    """`PyJSONDecodeError` (runtime-ts/src/pyjson.ts): CPython's `json.JSONDecodeError` as a JS
    Error, its message `str()` of the one CPython raised."""

    _js_name = "PyJSONDecodeError"
    # J103-DM (F4 (i)): CPython's class name, as Node's `name` is since then.
    name = "JSONDecodeError"


class _TaggedDict:
    # The marker that closes a dict in `_tagged`: its values are converted (they were pushed after
    # it), so the Map is built from them.
    pass


def _tagged_close(into, at):
    keys, values = into[at]
    held = _JsMap()
    held._entries = dict(zip(keys, values, strict=True))
    into[at] = {"t": "dict", "v": held}


class _NotFast(Exception):
    # J93-P: raised by a fast path of `_tagged` / `_untagged` for a value it does not take; the
    # caller then runs the general path over the WHOLE value, so the answer (or the exception) is
    # the general path's. The fast paths only read, so starting over is safe.
    pass


def _tagged_fast(item):
    # J93-P: `_tagged_general` as one recursive pass for the values `json.loads` builds: `str`,
    # `dict` (keys `str`), `list`, `int`, None, `bool`, `float`, each matched by exact type. The
    # same tree: a dict a `_JsMap` whose `_entries` is a dict in the dict's order (what
    # `_tagged_close` builds), a list a list in its order. Anything else is `_NotFast`.
    kind = type(item)
    if kind is str:
        return {"t": "str", "v": item}
    if kind is dict:
        held = _JsMap()
        held._entries = {k: _tagged_fast(v) for k, v in item.items()}
        return {"t": "dict", "v": held}
    if kind is list:
        return {"t": "list", "v": [_tagged_fast(x) for x in item]}
    if kind is int:
        return {"t": "int", "v": _JsBigInt(item)}
    if item is None:
        return {"t": "null"}
    if kind is bool:
        return {"t": "bool", "v": item}
    if kind is float:
        return {"t": "float", "v": item}
    raise _NotFast


def _tagged(value):
    # J93-P: the fast pass, or `_tagged_general` over the whole value when the fast one refuses
    # it or recurses past the interpreter's limit (a document `json.loads` read deeper than the
    # stack left: the general path is iterative). Both build the same tree (`tests/j93p.rs`).
    try:
        return _tagged_fast(value)
    except (_NotFast, RecursionError):
        return _tagged_general(value)


def _tagged_general(value):
    # A `json.loads` value as the TypeScript's `PyValue`: `{t, v}`, ints as BigInts (the int/float
    # kind is what the tag keeps), dicts as Maps in the dict's order. Iterative, so a document
    # `json.loads` read is converted at any depth it reached.
    out = [None]
    work = [(value, out, 0)]
    while work:
        item, into, at = work.pop()
        if item is _TaggedDict:
            _tagged_close(into, at)
            continue
        if item is None:
            into[at] = {"t": "null"}
        elif item is True or item is False:
            into[at] = {"t": "bool", "v": item}
        elif type(item) is int:
            into[at] = {"t": "int", "v": _JsBigInt(item)}
        elif type(item) is float:
            into[at] = {"t": "float", "v": item}
        elif type(item) is str:
            into[at] = {"t": "str", "v": item}
        elif type(item) is list:
            items = [None] * len(item)
            into[at] = {"t": "list", "v": items}
            work.extend((x, items, i) for i, x in enumerate(item))
        else:
            keys = list(item)
            values = [None] * len(keys)
            into[at] = (keys, values)
            work.append((_TaggedDict, into, at))
            work.extend((item[k], values, i) for i, k in enumerate(keys))
    return out[0]


def _parse_json_depth():
    """J89-5e: the deepest nesting `parse_json` reads, counted as `JSON.parse` nests (each array or
    object one level, the outermost included: `[]` is 1, `[[]]` is 2). CPython's own limit is not
    one number: 3.11's C scanner is bounded by `sys.getrecursionlimit()` less the caller's frames
    (991 at the top level, 978 on the MCP and hook paths, measured), 3.12 and 3.13 read to ~9,994
    and 3.14 has no fixed limit. A fixed depth below all of them keeps Python's answer off the
    CPython version and its recursion limit (ruled: docs/porting.md, the J89-5d/J89-5e row).

    It is `PARSE_JSON_DEPTH` of the generated `jsondepth` module (#316 J103-AX, J103-AR M5: spelled
    once, in `runtime-ts/src/jsondepth.ts`; Node's `parseJson` stops at the same opener), read
    here when a text is parsed so the adapter module imports no generated module when it loads."""
    from .jsondepth import PARSE_JSON_DEPTH

    return PARSE_JSON_DEPTH

# A JSON string (an unterminated one runs to the end, as `json.loads` would refuse it there) or
# one bracket: what `_json_too_deep` steps over to count nesting.
_JSON_NESTING = _re.compile(r'"(?:[^"\\]+|\\.)*"?|[\[\]{}]', _re.DOTALL)


def _json_too_deep(text):
    """True when `json.loads(text)`, reading without a depth limit, would open an array or object
    `_parse_json_depth() + 1` deep: the text is well-formed up to that opener, which is where a
    recursive descent with `_parse_json_depth()` levels of stack stops. A text that is malformed
    before it is not too deep; `json.loads` refuses it with its own message. Never recurses."""
    limit = _parse_json_depth()
    if text.count("[") + text.count("{") <= limit:
        return False
    depth = 0
    for match in _JSON_NESTING.finditer(text):
        token = match.group()
        if token[0] == '"':
            continue
        if token in "[{":
            depth += 1
            if depth > limit:
                cut = match.start()
                break
        else:
            depth -= 1
            if depth < 0:
                return False
    else:
        return False
    # The opener at `cut` is reached exactly when the text before it is a well-formed prefix that
    # wants a value there: `json.loads` of that prefix stops at its end with `Expecting value`.
    try:
        _stdlib312().json_loads(text[:cut])
    except _json.JSONDecodeError as error:
        return error.msg == "Expecting value" and error.pos == cut
    except RecursionError:
        # Not reached on a supported CPython (the prefix is at most 512 deep); were it, the whole
        # text would not read either.
        return True
    return False


def parse_json(text, *_):
    """`parseJson` (runtime-ts/src/pyjson.ts): `json.loads(text)`, which it ports, answered as the
    tagged `PyValue` the TypeScript returns; a malformed text is `PyJSONDecodeError` with CPython's
    message, so a compiled `catch` sees it.

    A text nested past `PARSE_JSON_DEPTH` (512, `jsondepth.ts`) is the RangeError `Maximum call stack size
    exceeded`, which is what `parseJson`, a recursive descent, throws past its stack: a compiled
    `catch` sees it as it sees Node's (J89-5d, ruled: a crash is a bug; J89-5e, ruled: the depth is
    Python's own, so the answer does not move with the CPython version or its recursion limit).
    Between 512 and Node's stack (1,562 cold) the two differ, by ruling: docs/porting.md, the
    J89-5d/J89-5e row. `RecursionError` stays mapped the same way, as the backstop."""
    if not isinstance(text, str):
        raise TypeError("crabpot: parseJson of anything but a string is outside the subset")
    return _tagged(_json_loads_bounded(text))


def _json_loads_bounded(text, **options):
    # `parse_json`'s read (J94-4P: shared with `parse_json_js`, which may pass `parse_int`): the
    # 512 depth, then `json.loads`.
    if _json_too_deep(text):
        raise _JsRangeError("Maximum call stack size exceeded")
    try:
        return _stdlib312().json_loads(text, **options)
    except RecursionError:
        raise _JsRangeError("Maximum call stack size exceeded") from None
    except ValueError as error:
        raise PyJSONDecodeError(str(error)) from None


def _json_tag(item):
    # J94-4P: the `t` `_tagged` gives a value `json.loads` builds (each matched by exact type).
    kind = type(item)
    if kind is str:
        return "str"
    if kind is dict:
        return "dict"
    if kind is list:
        return "list"
    if kind is int:
        return "int"
    if item is None:
        return "null"
    if kind is bool:
        return "bool"
    if kind is float:
        return "float"
    raise TypeError("crabpot: parseJsonJs of a " + kind.__name__ + " is outside the subset")


_JSON_DIGITS_TO_ZERO = bytes.maketrans(b"123456789", b"000000000")
_JSON_SIXTEEN_ZEROS = b"0" * 16


def parse_json_js(text, *_):
    """`parseJsonJs` (runtime-ts/src/pyjson.ts, J94-4P): `toJs(parseJson(text))` with the tag of the
    document and, for a dict, of each value, as `{t, tags, value}`; `parse_json`'s refusals.

    `to_js(_tagged(v))` of what `json.loads` built is `v` again, container for container and in
    the same order, but for an int past 2**53, which `to_js` rounds (`_js_num`). An int token of
    15 digits or fewer is below 2**53, so a text with no run of 16 ASCII digits (no byte of a
    multi-byte UTF-8 sequence is one) has none, and `v` is the answer. A text with such a run (a
    hex digest may hold one) is read with a `parse_int` that is `int` and notes an int outside
    +-2**53 (`int(token)` is what `json.loads` makes of an int token itself, its `ValueError`
    included); only a `v` holding one takes the tagged way. `v` is fresh from `json.loads`:
    nothing else holds it."""
    if not isinstance(text, str):
        raise TypeError("crabpot: parseJsonJs of anything but a string is outside the subset")
    digits = text.encode("utf-8", "surrogatepass").translate(_JSON_DIGITS_TO_ZERO)
    unsafe = []
    if _JSON_SIXTEEN_ZEROS in digits:

        def parse_int(token):
            number = int(token)
            if not -(2**53) <= number <= 2**53:
                unsafe.append(number)
            return number

        value = _json_loads_bounded(text, parse_int=parse_int)
    else:
        value = _json_loads_bounded(text)
    tags = _JsMap()
    if type(value) is dict:
        tags._entries = {k: _json_tag(v) for k, v in value.items()}
    value_js = _to_js(_tagged(value)) if unsafe else value
    return {"t": _json_tag(value), "tags": tags, "value": value_js}


def _untagged_fast(item):
    # J93-P: `_untagged_general` as one recursive pass for a well-formed `PyValue`: a plain dict
    # whose `t` is one of the seven tags; a `dict` tag's `v` a plain `_JsMap` with `_keys` None
    # (so iterating it yields `_entries` in order, each key as stored), a `list` tag's `v` a list,
    # an `int` tag's `v` a `_JsBigInt`. Anything else is `_NotFast`: the general path answers it,
    # its TypeError included.
    if type(item) is not dict:
        raise _NotFast
    tag = item.get("t")
    if type(tag) is not str:
        raise _NotFast
    if tag == "str" or tag == "bool" or tag == "float":
        return item["v"]
    if tag == "dict":
        held = item["v"]
        if type(held) is not _JsMap or held._keys is not None:
            raise _NotFast
        return {k: _untagged_fast(v) for k, v in held._entries.items()}
    if tag == "list":
        items = item["v"]
        if type(items) is not list:
            raise _NotFast
        return [_untagged_fast(x) for x in items]
    if tag == "int":
        number = item["v"]
        if type(number) is not _JsBigInt:
            raise _NotFast
        return number.value
    if tag == "null":
        return None
    raise _NotFast


def _untagged(value):
    # J93-P: the fast pass, or `_untagged_general` over the whole value (as `_tagged`).
    try:
        return _untagged_fast(value)
    except (_NotFast, RecursionError):
        return _untagged_general(value)


def _untagged_general(value):
    # A `PyValue` as the Python value `json.dumps` is handed (iterative, as `_tagged`).
    out = [None]
    work = [(value, out, 0)]
    while work:
        item, into, at = work.pop()
        if item is _TaggedDict:
            keys, values = into[at]
            into[at] = dict(zip(keys, values, strict=True))
            continue
        tag = item["t"]
        if tag == "null":
            into[at] = None
        elif tag in ("bool", "float", "str"):
            into[at] = item["v"]
        elif tag == "int":
            into[at] = item["v"].value
        elif tag == "list":
            items = [None] * len(item["v"])
            into[at] = items
            work.extend((x, items, i) for i, x in enumerate(item["v"]))
        elif tag == "dict":
            pairs = list(item["v"])
            keys = [k for k, _ in pairs]
            values = [None] * len(pairs)
            into[at] = (keys, values)
            work.append((_TaggedDict, into, at))
            work.extend((v, values, i) for i, (_, v) in enumerate(pairs))
        else:
            raise TypeError("crabpot: dumpJson of anything but a PyValue is outside the subset")
    return out[0]


_DUMP_OPTIONS = frozenset({"indent", "sortKeys", "ensureAscii", "separators"})


def dump_json(value, options=_JS_UNDEFINED, *_):
    """`dumpJson` (runtime-ts/src/pyjson.ts): `json.dumps` with the options it ports (`indent`,
    `sort_keys`, `ensure_ascii`, `separators`; `allow_nan` and float `repr` as CPython's)."""
    options = _json_dump_options(options)
    plain = _untagged(value)
    return _json.dumps(plain, **_json_dump_kwargs(options))


def dump_json_js(value, options=_JS_UNDEFINED, *_):
    """`dumpJsonJs` (runtime-ts/src/pyjson.ts, J94-4P): `dump_json(from_js(value), options)`. The
    value is lifted in one pass (`_js_lifted`, which builds what `_untagged(from_js(value))` is);
    a value it does not take (it raises: a compiled class instance, an int past the double range,
    one nested past the stack) goes through `from_js` and `dump_json` themselves, so the answer or
    refusal is theirs. The lift only reads, so starting over cannot change either."""
    try:
        plain = _js_lifted(value)
    except Exception:  # noqa: BLE001 - every refusal is the general path's to answer
        return dump_json(from_js(value), options)
    options = _json_dump_options(options)
    return _json.dumps(plain, **_json_dump_kwargs(options))


def _json_dump_options(options):
    # `dump_json`'s options, refused before the value is untagged (J94-4P: shared with
    # `dump_json_js`, and split from `_json_dump_kwargs` to keep `dump_json`'s order).
    if options is _JS_UNDEFINED:
        options = {}
    if not isinstance(options, dict) or not set(options) <= _DUMP_OPTIONS:
        raise TypeError("crabpot: dumpJson with those options is outside the subset")
    return options


def _json_dump_kwargs(options):
    # `dump_json`'s options as `json.dumps` keywords, read after the value is untagged.
    def opt(name, default):
        got = options.get(name, _JS_UNDEFINED)
        return default if got is _JS_UNDEFINED or got is None else got

    separators = opt("separators", None)
    return {
        "indent": opt("indent", None),
        "sort_keys": opt("sortKeys", False) is True,
        "ensure_ascii": opt("ensureAscii", True) is not False,
        "separators": None if separators is None else (separators[0], separators[1]),
    }


def encode_basestring_ascii(text, *_):
    """`encodeBasestringAscii` (runtime-ts/src/pyjson.ts): CPython's
    `json.encoder.encode_basestring_ascii`, which it ports."""
    if not isinstance(text, str):
        raise TypeError(
            "crabpot: encodeBasestringAscii of anything but a string is outside the subset"
        )
    return _json.encoder.encode_basestring_ascii(text)


def py_decode_utf8(data, *_):
    """`pyDecodeUtf8` (runtime-ts/src/memory/pyfs.ts): `bytes.decode('utf-8')`, strict, a leading
    BOM kept, which it ports; a refusal is `PyUnicodeDecodeError` with CPython's message."""
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("crabpot: pyDecodeUtf8 of anything but a Buffer is outside the subset")
    try:
        return bytes(data).decode("utf-8")
    except UnicodeDecodeError as error:
        raise PyUnicodeDecodeError(str(error)) from None


def _node_utf8(text):
    # Node's UTF-8 encoding of a JS string: a surrogate pair is its character, a lone surrogate
    # the U+FFFD (EF BF BD) the encoder writes for it.
    try:
        # Strict UTF-8 refuses exactly the surrogate code points; anything else is Node's bytes.
        return text.encode("utf-8")
    except UnicodeEncodeError:
        pass
    units = text.encode("utf-16-le", "surrogatepass")
    return units.decode("utf-16-le", "replace").encode("utf-8")


def write_file_sync(path, data, options=_JS_UNDEFINED, *rest):
    """`fs.writeFileSync(path, string, 'utf8')`: opened `w` (O_TRUNC | O_CREAT | O_WRONLY, mode
    0o666 under the umask, binary), every byte of the string's UTF-8 written (Node loops until it
    is), closed. J94-8: `(path, buffer)` with no options, the buffer's bytes written the same
    way. J95-6: `(path, string, {flag: 'wx'})`, opened `wx` (O_EXCL added: a path that is there,
    a dangling link included, raises EEXIST and nothing is written), the string's UTF-8 as Node's
    default encoding writes it. J95-7B: `(path, string)` with no options is `'utf8'`, Node's
    default; `(fd, string)` writes the string's UTF-8 at the descriptor's position, looping to the
    end as Node's `writeFileSync` loops, and leaves the descriptor open (Node neither opens,
    truncates nor closes a descriptor it was handed). Another encoding or options object is
    outside the subset."""
    flags = _OPEN_FLAGS["w"]
    if (
        not rest
        and options is _JS_UNDEFINED
        and isinstance(path, int)
        and not isinstance(path, bool)
        and isinstance(data, str)
    ):
        view = memoryview(_node_utf8(data))
        while len(view):
            view = view[_os.write(path, view) :]
        return _JS_UNDEFINED
    if not rest and options is _JS_UNDEFINED and isinstance(data, (bytes, bytearray, memoryview)):
        payload = bytes(data)
    elif not rest and options is _JS_UNDEFINED and isinstance(data, str):
        payload = _node_utf8(data)
    elif not rest and isinstance(data, str) and options == {"flag": "wx"}:
        payload = _node_utf8(data)
        flags = _OPEN_FLAGS["wx"]
    elif rest or not isinstance(data, str) or options not in ("utf8", "utf-8"):
        raise TypeError(
            "crabpot: fs.writeFileSync of anything but (path, string[, 'utf8']), (path, string,"
            " {flag: 'wx'}), (path, buffer) or (fd, string) is outside the subset"
        )
    else:
        payload = _node_utf8(data)
    fd = _os.open(_node_path(path, "fs.writeFileSync"), flags | _BINARY, 0o666)
    try:
        view = memoryview(payload)
        while len(view):
            view = view[_os.write(fd, view) :]
    finally:
        _os.close(fd)
    return _JS_UNDEFINED


# ------------------------------------------------------------ J89-5b (#316 G3 U3): layers
#
# J103-B2 (owner ruling R5, 2026-12-11): the grants config is no longer read by PyYAML.
# `runtime-ts/src/memory/grantconfig.ts` is compiled with layers.ts, so `firstTokenTab` and
# `parseConfigDocument` are generated code and their adapters (`yaml.safe_load`) are retired. It
# imports the codec's `resolve_implicit_tag`, compiled in the same call (J105-PT82).


def py_is_file(path, *_):
    """`pyIsFile` (pyfs.ts): `Path.is_file()`, which it ports — 3.12's (`stdlib312.path_is_file`)."""
    return _stdlib312().path_is_file(_pathlib.Path(path))


class _PyResolveRuntimeError(_JsError, RuntimeError):
    """J95-X: a `RuntimeError` out of `Path.resolve()` (3.12's symlink loop) with JS's Error face,
    as `pyResolve`'s `PyRuntimeError` (name `RuntimeError`) is on Node: a compiled `catch` holds it
    and a Python caller it escapes to still sees a `RuntimeError` with the same text."""

    _js_name = "RuntimeError"
    name = "RuntimeError"

    def __reduce__(self):
        # J103-U1 (J103-DX found it beside F2): `pickle` finds a class by `__module__` and
        # `__qualname__`, which name the builtin here, so the default reduction is refused; pickle
        # as the builtin it stands for, with the same `args`, as `PyKeyError` does.
        return (RuntimeError, self.args)


# A traceback names these as CPython's own classes (`RuntimeError: ...`, `ValueError: ...`), the
# line v0.40.0's hook log carried for an uncaught one; `repr()` and `type(e).__name__` read
# `__name__`, so it names the builtin too (J103-UX, review row b: `RuntimeError('m')`).
_PyResolveRuntimeError.__module__ = "builtins"
_PyResolveRuntimeError.__name__ = _PyResolveRuntimeError.__qualname__ = "RuntimeError"


class _PyResolveValueError(_JsError, ValueError):
    """J95-X: a `ValueError` out of `Path.resolve()` (an embedded NUL) with JS's Error face, so a
    compiled `catch` holds it as v0.40.0's `except Exception` did; still a `ValueError` outside."""

    _js_name = "ValueError"
    name = "ValueError"

    def __reduce__(self):
        # J103-U1 (J103-DX found it beside F2): `pickle` finds a class by `__module__` and
        # `__qualname__`, which name the builtin here, so the default reduction is refused; pickle
        # as the builtin it stands for, with the same `args`, as `PyKeyError` does.
        return (ValueError, self.args)


_PyResolveValueError.__module__ = "builtins"
_PyResolveValueError.__name__ = _PyResolveValueError.__qualname__ = "ValueError"


class PyKeyError(_JsError, KeyError):
    """J103-D2 (#316 G11, X1): `PyKeyError` (runtime-ts/src/pysem.ts), CPython's `KeyError` for
    `mapping[key]` on a missing key with JS's Error face: `message` and `str()` the key's repr,
    `args` the key itself, and CPython's class name, so `repr()` reads `KeyError('score')` and
    `except KeyError` holds it, as it held the hand-written `rank`'s `entry["score"]`."""

    _js_name = "PyKeyError"
    name = "KeyError"

    def __init__(self, key=_JS_UNDEFINED, *_):
        _JsError.__init__(self, repr(key))
        self.args = (key,)

    def __reduce__(self):
        # J103-DX (F2): `pickle` finds a class by `__module__` and `__name__`, which name the
        # builtin here, so the default reduction is refused; pickle as the builtin it stands for,
        # with the same `args` (and so the same `str()` and `repr()`), as 0.40's builtin pickled.
        return (KeyError, self.args)


PyKeyError.__module__ = "builtins"
PyKeyError.__name__ = PyKeyError.__qualname__ = "KeyError"


class PyTypeError(_JsError, TypeError):
    """J103-D2 (#316 G11, X1): `PyTypeError` (runtime-ts/src/pysem.ts), CPython's `TypeError` with
    the sentence given (`'<' not supported between instances of 'str' and 'int'`), with JS's Error
    face and CPython's class name, so `except TypeError` holds it and `repr()` reads `TypeError(...)`."""

    _js_name = "PyTypeError"
    name = "TypeError"

    def __reduce__(self):
        # J103-DX (F2): `pickle` finds a class by `__module__` and `__name__`, which name the
        # builtin here, so the default reduction is refused; pickle as the builtin it stands for,
        # with the same `args` (and so the same `str()` and `repr()`), as 0.40's builtin pickled.
        return (TypeError, self.args)


PyTypeError.__module__ = "builtins"
PyTypeError.__name__ = PyTypeError.__qualname__ = "TypeError"


def _posix_joinrealpath_node(path, rest, seen):
    """CPython 3.12 `posixpath._joinrealpath` (strict=False), statement for statement as
    `joinRealpath` (pyfs.ts) ports it, with each `lstat`/`readlink` handed the name as Node's fs
    writes it (`_os_text`: an unencodable lone surrogate is U+FFFD), the string itself kept."""
    if rest.startswith("/"):
        rest = rest[1:]
        path = "/"
    while rest:
        name, _sep, rest = rest.partition("/")
        if not name or name == ".":
            continue
        if name == "..":
            if path:
                path, name = _os.path.split(path)
                if name == "..":
                    path = _os.path.join(path, "..", "..")
            else:
                path = ".."
            continue
        newpath = _os.path.join(path, name)
        try:
            is_link = _stat.S_ISLNK(_os.lstat(_os_text(newpath)).st_mode)
        except OSError:
            is_link = False
        if not is_link:
            path = newpath
            continue
        if newpath in seen:
            path = seen[newpath]
            if path is not None:
                continue
            return _os.path.join(newpath, rest), False
        seen[newpath] = None
        path, ok = _posix_joinrealpath_node(path, _os.readlink(_os_text(newpath)), seen)
        if not ok:
            return _os.path.join(path, rest), False
        seen[newpath] = path
    return path, True


def _posix_resolve_node(path):
    """`Path(path).resolve()` (3.12, strict=False) of a POSIX path holding a lone surrogate CPython
    cannot encode: the walk and the loop check on the names Node's fs receives (`pyResolve`'s, the
    G2 path policy), the caller's characters kept in the answer as Node keeps them."""
    resolved = _os.path.abspath(_posix_joinrealpath_node("", path, {})[0])
    try:
        _os.stat(_os_text(resolved))
    except OSError as e:
        if e.errno == _errno.ELOOP:
            raise RuntimeError(f"Symlink loop from {resolved!r}") from None
    return resolved


def py_resolve(path, *_):
    """`pyResolve` (pyfs.ts): `str(Path(path).resolve())`, which it ports (`strict=False`) — 3.12's,
    whose symlink loop raises `RuntimeError` (`stdlib312.path_resolve`).

    J95-X (F1, and v0.40.0's answers restored): a POSIX path holding a lone surrogate CPython cannot
    encode reaches the OS as Node's fs hands it over (`_posix_resolve_node`), as every fs adapter's
    path does, where CPython raised `UnicodeEncodeError`. A `RuntimeError` (a symlink loop) or a
    `ValueError` (an embedded NUL) leaves as the same class with JS's Error face, so a generated
    `catch` holds it where v0.40.0's `except Exception` held it (J95-7B's catch takes JS errors
    and `OSError` only)."""
    try:
        if _os.name != "nt" and isinstance(path, str) and _os_text(path) != path:
            return _posix_resolve_node(path)
        return str(_stdlib312().path_resolve(path))
    except RuntimeError as error:
        raise _PyResolveRuntimeError(str(error)) from None
    except ValueError as error:
        raise _PyResolveValueError(str(error)) from None


def py_stat_is_dir(path, *_):
    """`pyStatIsDir` (pyfs.ts): `stat.S_ISDIR(os.stat(path).st_mode)`, unguarded."""
    return _stat.S_ISDIR(_os.stat(_pathlib.Path(path)).st_mode)


def py_cwd(*_):
    """`pyCwd` (pyfs.ts): `str(Path.cwd())`."""
    return str(_pathlib.Path.cwd())


def _current_user_name():
    # The account name Node's `os.userInfo().username` gives (libuv: the passwd entry of the
    # effective uid on POSIX; the process token's user on Windows, where `USERNAME` is what
    # CPython's `ntpath.expanduser` compares), or None when there is no entry.
    if _os.name == "nt":
        return _os.environ.get("USERNAME")
    import pwd

    try:
        return pwd.getpwuid(_os.geteuid()).pw_name
    except KeyError:
        return None


def py_expanduser(path, *_):
    """`pyExpanduser` (pyfs.ts): `str(Path(path).expanduser())`, its `RuntimeError` included.

    J103-B2 (owner ruling 2026-12-11, "same unless forced"; J102-A F19): `~<another user>` is
    refused with the `RuntimeError` CPython raises for an unknown user, as Node refuses it (Node
    has no `getpwnam`). `~` and `~<the current user>` expand as before."""
    p = _pathlib.Path(path)
    first = p.parts[0] if p.parts else ""
    if not (p.drive or p.root) and first[:1] == "~" and first != "~":
        if first[1:] != _current_user_name():
            raise RuntimeError("Could not determine home directory.")
    return str(p.expanduser())


def py_is_absolute(path, *_):
    """`pyIsAbsolute` (pyfs.ts): `PurePath(path).is_absolute()` — 3.12's, where a Windows path is
    absolute only with a drive AND a root (`stdlib312.win_is_absolute`)."""
    if _os.name == "nt":
        return _stdlib312().win_is_absolute(path)
    return _pathlib.PurePath(path).is_absolute()


# J89-5c (#316 G3 U3: memory/dream). `pySubSpaces`, `pyIntDigits` and `formatFixed3` of
# `dreamseams.ts` are CPython's own behaviour; the module's scans are compiled (J105-PT93).
_DREAM_SPACES = _re.compile(r"\s+")


def _dream_text(name, text):
    if not isinstance(text, str):
        raise TypeError(f"crabpot: {name} of anything but a string is outside the subset")
    return text


def py_sub_spaces(text, *_):
    """`pySubSpaces` (dreamseams.ts): `re.sub(r"\\s+", " ", text)`."""
    return _DREAM_SPACES.sub(" ", _dream_text("pySubSpaces", text))


def py_int_digits(text, *_):
    """`pyIntDigits` (dreamseams.ts): CPython's `int(text)` (its `ValueError` included, but for a run
    of digits past the int-string limit), as a double; past the largest double, infinity."""
    text = _dream_text("pyIntDigits", text)
    try:
        n = int(text)
    except ValueError:
        # J89-5d (ruled: a crash is a bug): a run of digits past CPython's int-string limit
        # (`sys.get_int_max_str_digits()`, 4,300) is read as `pyIntDigits` reads it, the limit
        # left where it is: its leading zeros dropped, its value past the largest double infinity.
        # A digit this interpreter's database lacks (UCD 14.0, CPython 3.11) is read here too.
        from .unicodetables import decimal_value

        values = [int(decimal_value(ord(ch))) for ch in text]
        if not values or min(values) < 0:
            raise
        digits = "".join(map(str, values)).lstrip("0")
        if len(digits) > 400:
            return _math.inf
        n = int(digits or "0")
    try:
        return float(n)
    except OverflowError:
        return _math.inf


def format_fixed3(value, *_):
    """`formatFixed3` (dreamseams.ts): `f"{value:.3f}"`, no sign on a value that rounds to zero."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TypeError("crabpot: formatFixed3 of anything but a number is outside the subset")
    x = float(value)
    if x != x:
        return "nan"
    if x in (_math.inf, -_math.inf):
        return "inf" if x > 0 else "-inf"
    text = format(x, ".3f")
    if text.startswith("-") and not text.strip("-0."):
        text = text[1:]
    return text


# ---------------------------------------------------------------- J89-6 (#316 G3 U4): component


def _posix_resolve(paths):
    """`path.posix.resolve` (lib/path.js), statement for statement."""
    resolved = ""
    absolute = False
    i = len(paths) - 1
    while i >= -1 and not absolute:
        path = paths[i] if i >= 0 else _os.getcwd()
        i -= 1
        if not path:
            continue
        resolved = f"{path}/{resolved}"
        absolute = path[0] == "/"
    resolved = _posix_normalized(resolved, not absolute)
    if absolute:
        return "/" + resolved
    return resolved if resolved else "."


def _win32_units(text, start, end):
    """`StringPrototypeSlice(text, start, end)`: UTF-16 code units, a lone surrogate where a pair
    is cut."""
    units = text.encode("utf-16-le", "surrogatepass")[2 * start : 2 * end]
    return units.decode("utf-16-le", "surrogatepass")


def _win32_getenv(name):
    """`process.env[name]` on Windows: `GetEnvironmentVariableW`, which libuv reads it with.
    `os.environ` is the C runtime's copy, which is not relied on to hold the hidden `=D:`
    per-drive working directories, so it is asked only where there is no `kernel32` (the POSIX
    test seam). None for a variable that is not set or is empty (Node's `||` treats both alike)."""
    try:
        import ctypes

        kernel32 = vars(ctypes)["windll"].kernel32
    except (ImportError, KeyError, AttributeError):
        return _os.environ.get(name)
    size = 260
    while True:
        buffer = ctypes.create_unicode_buffer(size)
        got = kernel32.GetEnvironmentVariableW(name, buffer, size)
        if got == 0:
            return None
        if got < size:
            return buffer.value
        size = got


def _win32_resolve(paths):
    """`path.win32.resolve(...paths)` (Node v26.13.0's lib/path.js), statement for statement, on
    Windows (`isWindows`, so the working directory is never rewritten): the per-drive working
    directory a drive-relative path (`D:rel`) is resolved against is the `=D:` environment
    variable, else the process's, else `D:\\`; a UNC root is `\\\\server\\share` and a device root
    `\\\\.` or `\\\\?` (J93-RF, owner ruling 2026-11-29 on J93-R F2). Device names compare as
    `toLowerCase()` does, and the working directory's drive is read in UTF-16 code units."""
    resolved_device = ""
    resolved_tail = ""
    resolved_absolute = False
    i = len(paths) - 1
    while i >= -1:
        if i >= 0:
            path = paths[i]
            if not path:
                i -= 1
                continue
        elif not resolved_device:
            path = _os.getcwd()
            if not paths or (
                len(paths) == 1 and paths[0] in ("", ".") and _win32_separator(path[:1])
            ):
                return path
        else:
            path = _win32_getenv("=" + resolved_device) or _os.getcwd()
            if (
                _js_m_toLowerCase(_win32_units(path, 0, 2)) != _js_m_toLowerCase(resolved_device)
                and _win32_units(path, 2, 3) == "\\"
            ):
                path = resolved_device + "\\"
        i -= 1
        length = len(path)
        root_end = 0
        device = ""
        is_absolute = False
        code = path[0]
        if length == 1:
            if _win32_separator(code):
                root_end = 1
                is_absolute = True
        elif _win32_separator(code):
            is_absolute = True
            if _win32_separator(path[1]):
                j = 2
                last = j
                while j < length and not _win32_separator(path[j]):
                    j += 1
                if j < length and j != last:
                    first_part = path[last:j]
                    last = j
                    while j < length and _win32_separator(path[j]):
                        j += 1
                    if j < length and j != last:
                        last = j
                        while j < length and not _win32_separator(path[j]):
                            j += 1
                        if j == length or j != last:
                            if first_part not in (".", "?"):
                                device = "\\\\" + first_part + "\\" + path[last:j]
                                root_end = j
                            else:
                                device = "\\\\" + first_part
                                root_end = 4
            else:
                root_end = 1
        elif ("a" <= code <= "z" or "A" <= code <= "Z") and path[1] == ":":
            device = path[:2]
            root_end = 2
            if length > 2 and _win32_separator(path[2]):
                is_absolute = True
                root_end = 3
        if device:
            if resolved_device:
                if _js_m_toLowerCase(device) != _js_m_toLowerCase(resolved_device):
                    continue
            else:
                resolved_device = device
        if resolved_absolute:
            if resolved_device:
                break
        else:
            resolved_tail = path[root_end:] + "\\" + resolved_tail
            resolved_absolute = is_absolute
            if is_absolute and resolved_device:
                break
    resolved_tail = _normalize_string(
        resolved_tail, not resolved_absolute, "\\", _win32_separator
    )
    if resolved_absolute:
        return resolved_device + "\\" + resolved_tail
    return resolved_device + resolved_tail or "."


def path_resolve(*paths):
    """`path.resolve(...paths)` (Node's `lib/path.js`, statement for statement): `path.posix.resolve`
    on POSIX, `path.win32.resolve` on Windows (`_win32_resolve`: every shape Node answers, UNC,
    rooted, drive-relative and device paths included; J93-RF)."""
    for path in paths:
        if not isinstance(path, str):
            raise TypeError("crabpot: path.resolve of anything but strings is outside the subset")
    if _os.name != "nt":
        return _posix_resolve(list(paths))
    return _win32_resolve(list(paths))


def py_home(*_):
    """`pyHome` (pyfs.ts): `Path.home()`, as a string."""
    return str(_pathlib.Path.home())


def py_lower(text, *_):
    """`pyLower` (pysem.ts): `toLowerCase()`, the runtime's own (J89-7b). `str.lower()` was the
    reference's call, but CPython 3.11 to 3.13 have no lowercase for the 55 code points the
    runtime maps first (`'\u1c89x'.lower()` keeps U+1C89; Node lowers it to U+1C8A), and a final
    sigma beside a code point their table classifies apart from Node's; the runtime answers as
    Node does on every one, so `normalize_name` does too."""
    if not isinstance(text, str):
        raise TypeError("crabpot: pyLower of anything but a string is outside the subset")
    return _js_m_toLowerCase(text)


# ---------------------------------------------------------------- J90-2 (#316 G4): lock, hotindex


def performance_now(*_):
    """`performance.now()`: a monotonic clock in milliseconds, `time.monotonic()` (the clock the
    reference's lock read), only ever compared with another reading of itself."""
    return _time.monotonic() * 1000


def _libc_realpath():
    """libc's `realpath(3)` through ctypes (POSIX); None where ctypes or the symbol is missing."""
    global _LIBC_REALPATH
    if _LIBC_REALPATH is None:
        found = False
        try:
            import ctypes

            libc = ctypes.CDLL(None, use_errno=True)
            realpath = libc.realpath
            realpath.argtypes = [ctypes.c_char_p, ctypes.c_char_p]
            realpath.restype = ctypes.c_void_p
            free = libc.free
            free.argtypes = [ctypes.c_void_p]
            free.restype = None
            found = (ctypes, realpath, free)
        except (ImportError, OSError, AttributeError):
            found = False
        _LIBC_REALPATH = found
    return _LIBC_REALPATH or None


_LIBC_REALPATH = None


def _realpath_native(abs_path):
    """`fs.realpathSync.native(abs_path)`: libuv's `uv_fs_realpath`, which is `realpath(3)` on
    POSIX (the path encoded as `_node_path` hands it to the OS, the answer decoded as Node decodes
    a name, one U+FFFD per invalid subpart) and `GetFinalPathNameByHandleW` on Windows (CPython's
    strict `ntpath.realpath` calls the same); any failure an OSError."""
    if _os.name == "nt":
        return _os.path.realpath(abs_path, strict=True)
    native = _libc_realpath()
    raw = _os.fsencode(abs_path)
    if native is None:
        resolved = _os.path.realpath(raw, strict=True)
    else:
        ctypes, realpath, free = native
        if b"\0" in raw:
            raise OSError(_errno.EINVAL, "realpath")
        out = realpath(raw, None)
        if not out:
            err = ctypes.get_errno()
            raise OSError(err, _os.strerror(err))
        try:
            resolved = ctypes.string_at(out)
        finally:
            free(out)
    return resolved.decode("utf-8", "replace")


def node_realpath(path, *_):
    """`nodeRealpath` (runtime-ts/src/storage/realpath.ts), statement for statement: `path.resolve`
    (`path_resolve`), then `fs.realpathSync.native` (`_realpath_native`), and where that throws the
    parent resolved the same way joined with the name as spelled. J90-3 (#316 G4, the
    orchestrator's ruling on J90-2's divergence): Node's answer, so a path through a DANGLING
    symlink keeps the link as spelled (it was `os.path.realpath`, which follows it to its missing
    target), and a name the filesystem folds is spelled as the filesystem spells it."""
    if not isinstance(path, str):
        raise TypeError("crabpot: nodeRealpath of anything but a string path is outside the subset")
    if _os.name == "nt":
        absolute = _os.path.abspath(_os_text(path))
    else:
        absolute = path_resolve(_os_text(path))
    return _node_realpath_abs(absolute)


def _node_realpath_abs(absolute):
    try:
        return _realpath_native(absolute)
    except (OSError, ValueError):
        parent = path_dirname(absolute)
        if parent == absolute:
            return absolute
        return path_join(_node_realpath_abs(parent), path_basename(absolute))


# J90-P7 (#316 G4): `fromJs` (`_lifted`) moved to the runtime as `_js_lifted`, unchanged, so a
# mypyc build compiles it (this module is never compiled).
_lifted = _js_lifted


def dump_js_value(value, options=_JS_UNDEFINED, float_key=_JS_UNDEFINED, *_):
    """`dumpJsValue` (runtime-ts/src/pyjson.ts): `dump_json` of `fromJs(value)` (`_lifted`), with
    `float_key` of a top-level plain object holding a number written as a float (`4.0`)."""
    if options is _JS_UNDEFINED:
        options = {}
    if not isinstance(options, dict) or not set(options) <= _DUMP_OPTIONS:
        raise TypeError("crabpot: dumpJsValue with those options is outside the subset")

    def opt(name, default):
        got = options.get(name, _JS_UNDEFINED)
        return default if got is _JS_UNDEFINED or got is None else got

    lifted = _lifted(value)
    if (
        float_key is not _JS_UNDEFINED
        and type(value) is dict
        and float_key in value
        and type(value[float_key]) in (int, float)
    ):
        lifted = dict(lifted)
        lifted[float_key] = float(value[float_key])
    separators = opt("separators", None)
    return _json.dumps(
        lifted,
        indent=opt("indent", None),
        sort_keys=opt("sortKeys", False) is True,
        ensure_ascii=opt("ensureAscii", True) is not False,
        separators=None if separators is None else (separators[0], separators[1]),
    )


# ---------------------------------------------------------------- J90-3 (#316 G4): coldindex,
# retention, tiers


def unlink_sync(path, *_):
    """`fs.unlinkSync(path)`: unlink(2), which `os.unlink` calls (a directory refused by the OS:
    EPERM on macOS, EISDIR on Linux, as Node's binding gets it); a failure is CPython's OSError."""
    _os.unlink(_node_path(path, "fs.unlinkSync"))
    return _JS_UNDEFINED


def utimes_sync(path, atime, mtime, *_):
    """`fs.utimesSync(path, atime, mtime)`: `os.utime`, the times in seconds as numbers."""
    if type(atime) not in (int, float) or type(mtime) not in (int, float):
        raise TypeError("crabpot: fs.utimesSync with times that are no numbers is outside the subset")
    _os.utime(_node_path(path, "fs.utimesSync"), (atime, mtime))
    return _JS_UNDEFINED


def rmdir_sync(path, *rest):
    """`fs.rmdirSync(path)`: rmdir(2), which `os.rmdir` calls (ENOTEMPTY / ENOTDIR / ENOENT as the
    OS answers); options (`recursive`) are outside the subset."""
    if rest:
        raise TypeError("crabpot: fs.rmdirSync options are outside the subset")
    _os.rmdir(_node_path(path, "fs.rmdirSync"))
    return _JS_UNDEFINED


# `path.sep`: the platform's separator, as `path` is `path.posix` or `path.win32`.
PATH_SEP = "\\" if _os.name == "nt" else "/"


def _posix_relative(source, target):
    """`path.posix.relative` (lib/path.js), statement for statement."""
    if source == target:
        return ""
    source = _posix_resolve([source])
    target = _posix_resolve([target])
    if source == target:
        return ""
    from_start = 1
    from_end = len(source)
    from_len = from_end - from_start
    to_start = 1
    to_len = len(target) - to_start
    length = from_len if from_len < to_len else to_len
    last_common_sep = -1
    i = 0
    while i < length:
        from_code = source[from_start + i]
        if from_code != target[to_start + i]:
            break
        if from_code == "/":
            last_common_sep = i
        i += 1
    if i == length:
        if to_len > length:
            if target[to_start + i] == "/":
                return target[to_start + i + 1 :]
            if i == 0:
                return target[to_start + i :]
        elif from_len > length:
            if source[from_start + i] == "/":
                last_common_sep = i
            elif i == 0:
                last_common_sep = 0
    out = ""
    i = from_start + last_common_sep + 1
    while i <= from_end:
        if i == from_end or source[i] == "/":
            out += ".." if len(out) == 0 else "/.."
        i += 1
    return f"{out}{target[to_start + last_common_sep :]}"


def path_relative(source, target, *_):
    """`path.relative(from, to)`: `path.posix.relative` ported statement for statement (code points
    for UTF-16 units: only `/` is compared by position, and a pair differing in either unit differs
    as a code point, so every cut lands on the same character); on Windows CPython's
    `ntpath.relpath`, which answers `path.win32.relative`'s path for a `to` under `from` (the one
    shape compiled code passes, `retention.ts`'s `rel`; unmeasured on Windows)."""
    if not isinstance(source, str) or not isinstance(target, str):
        raise TypeError("crabpot: path.relative of anything but strings is outside the subset")
    if _os.name == "nt":
        return _os.path.relpath(target, source)
    return _posix_relative(source, target)


class _ColdFs(_JsObject):
    """`coldFs` (runtime-ts/src/storage/coldfs.ts): the reads `coldindex.ts` makes, one object a
    test swaps a method on. `readFileSync(p)` is the builtin `open(p, encoding="utf-8")` read
    whole, the reference's `_read_json` (`bantamkit.storage.coldindex` on 743b54b9), which
    `pyReadText` ports (strict UTF-8, universal newlines, `_store_path`'s path policy); `open` is
    looked up when called, so the Python test's `builtins.open` spy still sees every read."""

    _js_name = "Object"
    _js_own = frozenset({"readFileSync"})
    _js_own_methods = frozenset({"readFileSync"})

    def readFileSync(self, path, *_):
        try:
            with open(_store_path(path, "pyReadText"), encoding="utf-8") as handle:
                return handle.read()
        except UnicodeDecodeError as error:
            raise PyUnicodeDecodeError(str(error)) from None


coldFs = _ColdFs()


def cold_error_text(error, *_):
    """`coldErrorText` (runtime-ts/src/storage/coldfs.ts): the text a `ColdIndexError` quotes,
    `str(e)` as the reference quoted it (`f"... unreadable: {e}"`): an OSError CPython's `str(e)`
    (which a `PyOSError`'s message is in Node), a `PyUnicodeDecodeError` CPython's decoder message
    (both runtimes). A text that is not JSON never reaches it since J90-3F: `coldindex.ts` throws
    its own `COLD_NOT_JSON` sentence, so neither parser's wording is quoted
    (`--suite storage-cold`)."""
    return str(error)


# The modules `runtime-ts/src/lazymodules.ts` loads late, by their names here.
LATE = ("dream", "grantconfig", "graph", "recallfile", "retention", "skillfile", "updatesignal")


def _late(name):
    if name not in LATE:
        raise KeyError(name)
    return _importlib.import_module("." + name, __package__)


def load_late():
    """`loadLate`: all of them now, for a server, whose files an update may replace while it is open."""
    for name in LATE:
        _late(name)


def dream_pass(project, profile, dry_run, *_):
    """`dream` (runtime-ts/src/lazymodules.ts), as the rest down to `start_update_signal`."""
    return _late("dream").dream(project, profile, dry_run)


def dream_reply(status, result, *_):
    return _late("dream").dream_reply(status, result)


def skill_parse(text, *_):
    return _late("skillfile").parse_skill(text)


def skill_state(home, *_):
    return _late("skillfile").read_state(home)


def skill_validate(doc, dirname, *_):
    return _late("skillfile").validate(doc, dirname)


def is_skill_file_error(e, *_):
    return isinstance(e, _late("skillfile").SkillFileError)


def config_first_tab(text, *_):
    return _late("grantconfig").first_token_tab(text)


def config_document(text, *_):
    return _late("grantconfig").parse_config_document(text)


def touch_file_links(file, layers, *_):
    return _late("recallfile").file_links(file, layers)


def touch_load_graph(home, repo, layers, *_):
    return _late("graph").TouchGraph(home, repo).load(layers)


def start_retention(home, cwd, *_):
    return _late("retention").maybe_spawn(home, cwd)


def start_older_hooks(home, *_):
    return _late("updatesignal").older_hooks(home)


def start_update_signal(platform, home, warn, *_):
    return _late("updatesignal").update_signal(platform, home, warn)


def spawn_retention_child(cwd, home, *_):
    """`spawnRetentionChild` (runtime-ts/src/storage/retentionspawn.ts): the reference's spawn
    (`maybe_spawn`): `python -m bantamkit.storage.retention <cwd> <home>`, detached and silent
    (stdin, stdout, stderr to the null device; a new session on POSIX, a detached process group on
    Windows), never waited for. True once started; False when the spawn fails in any way (the
    reference answered `failed` for any exception, as `maybeSpawn` answers for a missing child
    script or a spawn that throws)."""
    import subprocess
    import sys

    from . import gitsafe

    kwargs = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
        "close_fds": True,
        "env": gitsafe.program_env(),
    }
    if _os.name == "nt":
        kwargs["creationflags"] = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(
            subprocess, "CREATE_NEW_PROCESS_GROUP", 0
        )
    else:
        kwargs["start_new_session"] = True
    try:
        # J95-X (F1): each argv string as Node's spawn writes it (`_os_text`: an unencodable lone
        # surrogate is U+FFFD), where CPython's own encode raised and the spawn answered False.
        subprocess.Popen(
            [sys.executable, "-P", "-m", "bantamkit.storage.retention", _os_text(cwd), _os_text(home)],
            **kwargs,
        )
    except Exception:  # noqa: BLE001 - a spawn this cannot make is never a failed session
        return False
    return True


def hook_message(error, *_):
    """`message` (runtime-ts/src/hookmessage.ts): the text a hook arm logs for a caught error,
    the hand-written hook's `_message`, `str(e) or e.__class__.__name__`: CPython's sentence for
    an OSError, as the ruled `nativeError` row keeps it (J95-6)."""
    return str(error) or error.__class__.__name__


def process_cwd(*_):
    """`process.cwd()`: `os.getcwd()`, the reference's `current_cwd`; a deleted directory raises
    CPython's FileNotFoundError, which a compiled `catch` sees as Node's ENOENT."""
    return _os.getcwd()


# ---------------------------------------------------------------- J93-3 (#316 G5): shiftworkcore

_SAFE_INTEGER = 2**53 - 1


def _from_js(value):
    # `fromJs` over the value as JS holds it: a number (an int or a float here) is the double it
    # is (`_js_num`: an int past 2**53 rounds, past the double range it is an infinity), an int
    # tag when it is a safe integer and not -0, else a float tag; a Map's keys and a plain
    # object's are `String(key)`, the object's in `Object.entries` order.
    kind = type(value)
    if value is None or value is _JS_UNDEFINED:
        return {"t": "null"}
    if kind is bool:
        return {"t": "bool", "v": value}
    if kind is _JsBigInt:
        return {"t": "int", "v": value}
    if kind is int or kind is float:
        number = _js_num(value)
        if type(number) is int:
            if -_SAFE_INTEGER <= number <= _SAFE_INTEGER:
                return {"t": "int", "v": _JsBigInt(number)}
            return {"t": "float", "v": float(number)}
        if (
            number == number
            and number not in (_math.inf, -_math.inf)
            and number.is_integer()
            and -_SAFE_INTEGER <= number <= _SAFE_INTEGER
            and not (number == 0 and _math.copysign(1.0, number) < 0)
        ):
            return {"t": "int", "v": _JsBigInt(int(number))}
        return {"t": "float", "v": number}
    if kind is str:
        return {"t": "str", "v": value}
    if kind is list:
        return {"t": "list", "v": [_from_js(item) for item in value]}
    if isinstance(value, _JsMap):
        held = _JsMap()
        for key, item in value:
            held.set(_js_str(key), _from_js(item))
        return {"t": "dict", "v": held}
    if kind is dict or isinstance(value, _JsObject):
        held = _JsMap()
        for key, item in _js_object_entries(value):
            held.set(key, _from_js(item))
        return {"t": "dict", "v": held}
    raise _JsTypeError(f"cannot lift {_js_typeof(value)} into a PyValue")


def from_js(value=_JS_UNDEFINED, *_):
    """`fromJs` (runtime-ts/src/pyjson.ts): a JS value lifted into the tagged `PyValue`, as
    `json.loads` of `JSON.stringify` would type it in Python: `null` and `undefined` None, a
    number that is a safe integer and not -0 an int, any other number a float, a BigInt an int, a
    string, an array a list, a Map or a plain object a dict keyed by `String(key)`; anything else
    the TypeError the TypeScript throws."""
    return _from_js(value)


def _to_js(value):
    tag = value["t"]
    if tag == "null":
        return None
    if tag in ("bool", "float", "str"):
        return value["v"]
    if tag == "int":
        return _js_num(value["v"].value)
    if tag == "list":
        return [_to_js(item) for item in value["v"]]
    if tag == "dict":
        out = {}
        for key, item in value["v"]:
            out[key] = _to_js(item)
        return out
    raise TypeError("crabpot: toJs of anything but a PyValue is outside the subset")


def to_js(value, *_):
    """`toJs` (runtime-ts/src/pyjson.ts): a tagged `PyValue` lowered to the plain JS value."""
    return _to_js(value)


def repr_value(value, *_):
    """`reprValue` (runtime-ts/src/pyjson.ts): CPython's `repr()` of the value the tag holds, which
    it ports (`None`, `True`, an int's digits, `repr(float)`, `repr(str)`, a list `[a, b]`, a dict
    `{'k': v}` in its order)."""
    if not (isinstance(value, dict) and "t" in value):
        raise TypeError("crabpot: reprValue of anything but a PyValue is outside the subset")
    return _ucd15_repr(repr(_untagged(value)))


def pysem_truthy(value=_JS_UNDEFINED, *_):
    """`pyTruthy` (runtime-ts/src/pysem.ts): CPython's `bool()` of the value the tag holds, which it
    ports; `undefined` (a key `dict.get` would answer None for) is False."""
    if value is _JS_UNDEFINED:
        return False
    if not (isinstance(value, dict) and "t" in value):
        raise TypeError("crabpot: pyTruthy of anything but a PyValue is outside the subset")
    tag = value["t"]
    if tag == "null":
        return False
    if tag == "int":
        return value["v"].value != 0
    if tag == "dict":
        return len(value["v"]) > 0
    return bool(value["v"])


# ------------------------------------------------------- J93-4 (#316 G5): shiftwork, the I/O half


def parse_json_host_depth(text, *_):
    """`parseJsonHostDepth` (runtime-ts/src/pyjson.ts): `json.loads(text)` as `shiftwork.py` called
    it for the checkpoint and every ledger line, read to CPython's own depth (no `_json_too_deep`:
    the J93-2 ruling for a checkpoint past both limits is that each side raises its own class, so
    `RecursionError` goes on up as it did), answered tagged as `parse_json` answers; a malformed
    text is `PyJSONDecodeError` with CPython's message."""
    if not isinstance(text, str):
        raise TypeError("crabpot: parseJsonHostDepth of anything but a string is outside the subset")
    try:
        value = _stdlib312().json_loads(text)
    except _json.JSONDecodeError as error:
        wrapped = PyJSONDecodeError(str(error))
        # J103-D3: the CPython error itself, so a Python surface over a generated module can raise
        # the class its callers catch (`bantamkit.assets`), as `py_read_text`'s does.
        wrapped.python_error = error
        raise wrapped from None
    return _tagged(value)


def _plain_int(token):
    # J103-D7: `int(token)`, what `json.loads` makes of an int token itself (its `ValueError` past
    # 4,300 digits included), kept as the BigInt `plainValue` keeps outside +-2**53.
    number = int(token)
    return number if -(2**53) <= number <= 2**53 else _JsBigInt(number)


def parse_json_plain_host_depth(text, *_):
    """`parseJsonPlainHostDepth` (runtime-ts/src/pyjson.ts, J103-D7): `plainValue` of
    `parseJsonHostDepth(text)`, which is the value `json.loads(text)` built, container for container
    and in its order, with an int past 2**53 a `_JsBigInt` (the BigInt `plainValue` keeps), read to
    CPython's own depth; `parse_json_host_depth`'s refusals. An int token of 15 digits or fewer is
    below 2**53, so a text with no run of 16 ASCII digits (no byte of a multi-byte UTF-8 sequence is
    one) holds none past it and is read as it stands; one with such a run is read with a `parse_int`
    that keeps an int outside +-2**53 as a `_JsBigInt`. The tagged tree is never built."""
    if not isinstance(text, str):
        raise TypeError(
            "crabpot: parseJsonPlainHostDepth of anything but a string is outside the subset"
        )
    digits = text.encode("utf-8", "surrogatepass").translate(_JSON_DIGITS_TO_ZERO)
    try:
        if _JSON_SIXTEEN_ZEROS in digits:
            return _stdlib312().json_loads(text, parse_int=_plain_int)
        return _stdlib312().json_loads(text)
    except _json.JSONDecodeError as error:
        wrapped = PyJSONDecodeError(str(error))
        wrapped.python_error = error
        raise wrapped from None


def py_write_exclusive_synced(path, text, newlines, *_):
    """`pyWriteExclusiveSynced` (pyfs.ts, #351 item 1): the file opened exclusively, as text
    (`newlines`) or as UTF-8 bytes, then the buffer flushed and `os.fsync` of the descriptor before the
    close, so the rename that follows publishes blocks that are on the disk. The OSError of the
    open, the write or the fsync is CPython's own, as before."""
    target = _pathlib.Path(path)
    if newlines:
        with target.open("x", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
            handle.flush()
            _uv_fsync(handle.fileno())
    else:
        with target.open("xb") as handle:
            handle.write(text.encode("utf-8"))
            handle.flush()
            _uv_fsync(handle.fileno())
    return _JS_UNDEFINED


def py_fsync_dir(directory, *_):
    """`pyFsyncDir` (pyfs.ts, #351 item 1): the reference's `_fsync_dir` (retention), best effort:
    POSIX only, the directory opened read-only and fsynced, any OSError swallowed; whether a sync
    was made."""
    if _os.name == "nt":
        return False
    try:
        fd = _os.open(directory, _os.O_RDONLY)
    except OSError:
        return False
    try:
        _uv_fsync(fd)
        return True
    except OSError:
        return False
    finally:
        try:
            _os.close(fd)
        except OSError:
            pass


def spawn_sync(command, args=_JS_UNDEFINED, options=_JS_UNDEFINED, *rest):
    """`spawnSync` in the three calls the subset makes, each answered as the object Node returns
    (`status`, `signal`, `error`, `stdout` where the call reads it):

    - `spawnSync(command, {shell: true, cwd, stdio: 'ignore', timeout, killSignal: 'SIGKILL'})`,
      where shiftwork.ts runs a relay probe: Python is the reference, `shiftwork.py`'s
      `_probe_passes`, `subprocess.run(command, shell=True, cwd=cwd, stdin/stdout/stderr DEVNULL,
      timeout=timeout / 1000)` (which kills the shell with SIGKILL at the timeout, as the port's
      `killSignal` asks since J93-2). Answers `{status}` with the exit status, or `{status: null,
      error}` when the shell could not start or ran past the timeout.
    - J95-4 (touch/repo `gitRuns`): `spawnSync(file, argv, {env, timeout, windowsHide: true,
      stdio: 'ignore'})`: `_spawn_quiet`.
    - J95-4 (touch/repo `git`): `spawnSync(file, argv, {cwd, env, timeout, windowsHide: true,
      encoding: 'buffer', maxBuffer})`: `_spawn_capped`.
    """
    import subprocess as _subprocess

    if options is _JS_UNDEFINED and isinstance(args, dict):
        options = args
        keys = {"shell", "cwd", "stdio", "timeout", "killSignal"}
        if (
            rest
            or not isinstance(command, str)
            or set(options) != keys
            or options["shell"] is not True
            or options["stdio"] != "ignore"
            or options["killSignal"] != "SIGKILL"
        ):
            raise TypeError(
                "crabpot: spawnSync of anything but a relay probe's call is outside the subset"
            )
        try:
            done = _subprocess.run(
                command,
                shell=True,
                cwd=options["cwd"],
                stdin=_subprocess.DEVNULL,
                stdout=_subprocess.DEVNULL,
                stderr=_subprocess.DEVNULL,
                timeout=options["timeout"] / 1000,
                check=False,
            )
        except (OSError, _subprocess.SubprocessError) as error:
            return {"status": None, "error": error}
        return {"status": done.returncode}
    if (
        rest
        or not isinstance(command, str)
        or not isinstance(args, list)
        or not all(isinstance(a, str) for a in args)
        or not isinstance(options, dict)
        or not isinstance(options.get("env"), dict)
        or options.get("windowsHide") is not True
        or type(options.get("timeout")) not in (int, float)
    ):
        raise TypeError("crabpot: spawnSync of anything but git's calls is outside the subset")
    env = {str(k): str(v) for k, v in options["env"].items()}
    if set(options) == {"env", "timeout", "windowsHide", "stdio"} and options["stdio"] == "ignore":
        return _spawn_quiet([command, *args], env, options["timeout"])
    if (
        set(options) == {"cwd", "env", "timeout", "windowsHide", "encoding", "maxBuffer"}
        and options["encoding"] == "buffer"
        and isinstance(options["cwd"], str)
        and type(options["maxBuffer"]) in (int, float)
    ):
        return _spawn_capped(
            [command, *args], options["cwd"], env, options["timeout"], options["maxBuffer"]
        )
    raise TypeError("crabpot: spawnSync of anything but git's calls is outside the subset")


# Win32 `CREATE_NO_WINDOW`: what Node's `windowsHide: true` sets for a console child (#208 N3).
_CREATE_NO_WINDOW = 0x08000000


def _no_window():
    """The spawn kwargs for `windowsHide: true`: `creationflags=CREATE_NO_WINDOW` on win32 (so a
    git child never flashes a console window, #208 N3), nothing elsewhere (platform-checked: the
    argument is Windows-only)."""
    import subprocess as _subprocess
    import sys as _sys

    if _sys.platform == "win32":
        return {"creationflags": getattr(_subprocess, "CREATE_NO_WINDOW", _CREATE_NO_WINDOW)}
    return {}


def _spawn_error(code):
    """An OSError of the errno named `code`, as Node's `spawnSync` sets `error` (its `code` is
    what a compiled read of `r.error.code` answers)."""
    number = getattr(_errno, code)
    return OSError(number, f"spawnSync {code}")


def _signal_name(returncode):
    """Node's `signal` for a child a signal ended (a negative `returncode`), else None."""
    import signal as _signal

    if returncode >= 0:
        return None
    try:
        return _signal.Signals(-returncode).name
    except ValueError:
        return f"SIG{-returncode}"


def _spawn_quiet(argv, env, timeout):
    """`spawnSync(argv[0], argv[1:], {env, timeout, windowsHide: true, stdio: 'ignore'})`: the
    reference's `_git_runs` (`subprocess.run`, every stream DEVNULL, `timeout / 1000`). Past the
    timeout the child is killed and the answer is Node's `{status: null, signal, error: ETIMEDOUT}`;
    a spawn that fails is `{status: null, error}` with the OSError (`code` its errno's name);
    otherwise `{status, signal}` (a signal: `status` null and its name)."""
    import subprocess as _subprocess

    try:
        done = _subprocess.run(  # argv list, no shell
            argv,
            stdin=_subprocess.DEVNULL,
            stdout=_subprocess.DEVNULL,
            stderr=_subprocess.DEVNULL,
            timeout=timeout / 1000,
            env=env,
            check=False,
            **_no_window(),
        )
    except _subprocess.TimeoutExpired:
        return {"status": None, "signal": "SIGKILL", "error": _spawn_error("ETIMEDOUT")}
    except OSError as error:
        return {"status": None, "signal": None, "error": error}
    signal = _signal_name(done.returncode)
    return {"status": None if signal else done.returncode, "signal": signal}


def _spawn_capped(argv, cwd, env, timeout, cap):
    """`spawnSync(argv[0], argv[1:], {cwd, env, timeout, windowsHide: true, encoding: 'buffer',
    maxBuffer: cap})`, as Node bounds it (J95-4, owner ruling 2026-12-04 Q15): stdin empty, stdout
    and stderr each read to at most `cap` bytes; one byte more kills the child and answers
    `{status: null, error: ENOBUFS}` (no unbounded read), running past `timeout` ms kills it and
    answers `{status: null, signal, error: ETIMEDOUT}`, a spawn that fails `{status: null, error}`;
    otherwise `{status, signal, stdout}` with stdout the bytes read (a Buffer). The child is always
    reaped before the answer."""
    child = spawn_piped(argv, cwd, env)
    if isinstance(child, OSError):
        return {"status": None, "signal": None, "error": child, "stdout": None}
    return finish_capped(child, timeout, cap)


def spawn_piped(argv, cwd, env):
    """The first half of `_spawn_capped`: the child, started, or the OSError."""
    import subprocess as _subprocess

    try:
        return _subprocess.Popen(  # argv list, no shell
            argv,
            cwd=cwd,
            env=env,
            stdin=_subprocess.DEVNULL,
            stdout=_subprocess.PIPE,
            stderr=_subprocess.PIPE,
            **_no_window(),
        )
    except OSError as error:
        return error


def finish_capped(child, timeout, cap):
    """The second half: `child` read and waited for, `timeout` ms from now."""
    import subprocess as _subprocess
    import threading as _threading

    over = _threading.Event()
    held = [bytearray(), bytearray()]

    def drain(stream, buf):
        try:
            while True:
                chunk = stream.read1(65536)
                if not chunk:
                    return
                buf += chunk
                if len(buf) > cap:
                    over.set()
                    return
        except (OSError, ValueError):
            return

    readers = [
        _threading.Thread(target=drain, args=(child.stdout, held[0]), daemon=True),
        _threading.Thread(target=drain, args=(child.stderr, held[1]), daemon=True),
    ]
    for reader in readers:
        reader.start()
    deadline = _time.monotonic() + timeout / 1000
    timed_out = False
    for reader in readers:
        while reader.is_alive() and not over.is_set():
            left = deadline - _time.monotonic()
            if left <= 0:
                timed_out = True
                break
            reader.join(min(left, 0.05))
        if timed_out or over.is_set():
            break
    if not timed_out and not over.is_set():
        try:
            child.wait(max(deadline - _time.monotonic(), 0))
        except _subprocess.TimeoutExpired:
            timed_out = True
    killed = timed_out or over.is_set()
    if killed:
        child.kill()
    child.wait()
    for reader in readers:
        # A killed child's grandchild can hold a pipe open: give the readers a moment, never wait
        # on them (the reference's `subprocess.run` only waits for the killed child itself).
        reader.join(0.2 if killed else None)
    if not any(reader.is_alive() for reader in readers):
        child.stdout.close()
        child.stderr.close()
    # Every answer holds the four members `git()` reads, `error` undefined when there is none (as
    # Node leaves it); a killed child's partial `stdout` is the bytes read so far.
    if over.is_set():
        return {
            "status": None,
            "signal": None,
            "error": _spawn_error("ENOBUFS"),
            "stdout": bytes(held[0]),
        }
    if timed_out:
        return {
            "status": None,
            "signal": "SIGKILL",
            "error": _spawn_error("ETIMEDOUT"),
            "stdout": bytes(held[0]),
        }
    signal = _signal_name(child.returncode)
    return {
        "status": None if signal else child.returncode,
        "signal": signal,
        "error": _JS_UNDEFINED,
        "stdout": bytes(held[0]),
        "stderr": bytes(held[1]),
    }


def access_sync(path, mode=_JS_UNDEFINED, *rest):
    """`fs.accessSync(path, X_OK)` (J95-4, touch/repo's stat walk, POSIX only): `access(2)` with
    the real uid, which `os.access` calls. A path that cannot be stat'ed raises that OSError
    (ENOENT, ENOTDIR, as Node's binding gets them); one this user may not execute is EACCES. J95-6:
    `R_OK` (4) too (hooknative's `readableFile`), one this user may not read being EACCES. Only the
    `X_OK` (1) and `R_OK` (4) modes are in the subset."""
    if rest or isinstance(mode, bool) or mode not in (1, 4):
        raise TypeError(
            "crabpot: fs.accessSync with a mode other than X_OK or R_OK is outside the subset"
        )
    target = _node_path(path, "fs.accessSync")
    _os.stat(target)
    if not _os.access(target, _os.X_OK if mode == 1 else _os.R_OK):
        raise OSError(_errno.EACCES, _os.strerror(_errno.EACCES), path)
    return _JS_UNDEFINED


class PyJsonSchemaUnsupported(_JsError):
    """`PyJsonSchemaUnsupported` (runtime-ts/src/pyjsonschema.ts): what the compiled
    `schemacheck.checkSchema` raises for a schema it cannot use (J103-D6, F18), its message led by
    `jsonschema seam: ` as the TypeScript constructor leads it."""

    _js_name = "PyJsonSchemaUnsupported"
    name = "PyJsonSchemaUnsupported"

    def __init__(self, message=_JS_UNDEFINED, *_):
        text = "" if message is _JS_UNDEFINED else _js_str(message)
        _JsError.__init__(self, "jsonschema seam: " + text)


def check_schema(schema, *_):
    """`checkSchema` (runtime-ts/src/pyjsonschema.ts, which re-exports `schemacheck.ts`'s): the
    generated `schemacheck.check_schema` (J103-D6, F18), the schema as tagged as the TypeScript
    hands it, so a shape the port refuses is refused in the port's words. A schema it accepts is
    then checked against `jsonschema`'s metaschema as before (`shiftwork.py`'s
    `_accounting_schema`), as a backstop: since J103-DX (F4 (ii)) the generated check refuses every
    shape the metaschema types (`{"title": 3}`, `{"prefixItems": []}` included), so only a `format`
    a checker of this environment asserts (none installed here) could still reach it, never
    handing `schema_error` a schema its engine would refuse."""
    import jsonschema as _jsonschema

    from . import schemacheck as _schemacheck

    _schemacheck.check_schema(schema)
    if isinstance(schema, dict) and set(schema) <= {"t", "v"} and "t" in schema:
        schema = _untagged(schema)
    try:
        _jsonschema.validators.validator_for(schema).check_schema(schema)
    except _jsonschema.SchemaError as error:
        raise PyJsonSchemaUnsupported(str(error)) from None
    return _JS_UNDEFINED


# ---------------------------------------------------------------- J94-5 (#316 G6): skillaudit, skillhost


def realpath_sync(path, *rest):
    """`fs.realpathSync(path)` (no options): Node v26's JS `realpathSync` (lib/fs.js), statement for
    statement on POSIX. `path.resolve` first (so `..` is popped lexically), then each component is
    `lstat`ed from the root; a symlink's target (`stat` once, which throws for a dangling link or a
    loop, then `readlink`, decoded as Node decodes a name) is resolved against the part before it,
    the rest of the path joined on, and the walk starts over, a link read once per `dev:ino`. A
    component known not to be a link is not `lstat`ed again; after a link whose target is a pipe
    or a socket, the first such component ends the walk (`reachedPipeOrSocket`). Every failure is
    the OSError CPython raises for that call, as Node throws it. The answer keeps the spelling it
    was given (no case folding). On Windows, CPython's strict `ntpath.realpath` (unmeasured
    there, as `_realpath_native`)."""
    if rest:
        raise TypeError("crabpot: fs.realpathSync options are outside the subset")
    text = _node_path(path, "fs.realpathSync")
    if _os.name == "nt":
        return _os.path.realpath(text, strict=True)
    p = path_resolve(text)
    seen_links = {}
    known_hard = set()
    reached_pipe_or_socket = False
    current = base = "/"
    pos = 1
    while pos < len(p):
        result = p.find("/", pos)
        previous = current
        if result == -1:
            last = p[pos:]
            current += last
            base = previous + last
            pos = len(p)
        else:
            current += p[pos : result + 1]
            base = previous + p[pos:result]
            pos = result + 1
        if base in known_hard:
            if reached_pipe_or_socket:
                break
            continue
        st = _os.lstat(base)
        if not _stat.S_ISLNK(st.st_mode):
            known_hard.add(base)
            continue
        link_id = (st.st_dev, st.st_ino)
        link_target = seen_links.get(link_id)
        if link_target is None:
            target = _os.stat(base)
            mode = target.st_mode
            reached_pipe_or_socket = _stat.S_ISFIFO(mode) or _stat.S_ISSOCK(mode)
            link_target = _os.readlink(_os.fsencode(base)).decode("utf-8", "replace")
        resolved_link = path_resolve(previous, link_target)
        seen_links[link_id] = link_target
        p = path_resolve(resolved_link, p[pos:])
        current = base = "/"
        pos = 1
    return p


def realpath_sync_native(path, *rest):
    """`fs.realpathSync.native(path)` (no options): libuv's `uv_fs_realpath`, `realpath(3)` on POSIX
    (`_realpath_native`: the path as `_node_path` hands it to the OS, the answer decoded as Node
    decodes a name), so a name a case-insensitive filesystem folds is answered as the filesystem
    spells it; a relative path is resolved against the working directory, as realpath(3) does.
    Any failure an OSError, as Node throws."""
    if rest:
        raise TypeError("crabpot: fs.realpathSync.native options are outside the subset")
    return _realpath_native(_node_path(path, "fs.realpathSync.native"))


class Dirent(_JsObject):
    """`fs.Dirent` from `readdirSync(path, {withFileTypes: true})`: `name` and the type tests,
    each answered from the entry's type as the directory reports it (`d_type`), an `lstat` where it
    reports none, as libuv and Node's `getDirents` decide it; a symbolic link is never followed.
    `os.scandir`'s `is_symlink()` / `is_dir(follow_symlinks=False)` / `is_file(follow_symlinks=
    False)` make the same tests."""

    _js_name = "Dirent"
    _js_own = frozenset({"name", "isDirectory", "isFile", "isSymbolicLink"})
    _js_own_methods = frozenset({"isDirectory", "isFile", "isSymbolicLink"})

    def __init__(self, name, kind, *_):
        self.__dict__.update(name=name, _js_kind=kind)

    def isDirectory(self, *_):
        return self._js_kind == "dir"

    def isFile(self, *_):
        return self._js_kind == "file"

    def isSymbolicLink(self, *_):
        return self._js_kind == "link"


def _dirent_kind_nt(entry):
    """`_dirent_kind` on Windows (J95-J, owner ruling 2026-12-04: fix before 1.0.0). libuv's
    `scandir` types an entry with FILE_ATTRIBUTE_REPARSE_POINT `UV__DT_LINK` (src/win/fs.c), so
    Node's `Dirent` answers a junction `isSymbolicLink()`; CPython's `DirEntry.is_symlink()` is
    true only for IO_REPARSE_TAG_SYMLINK and `is_dir(follow_symlinks=False)` true for a junction.
    A name-surrogate reparse point (`_nt_link`, J94-OF's test) is a link here, read from
    `entry.stat(follow_symlinks=False)`, which on Windows is the entry's cached find data (no
    system call). Unmeasured on Windows until CI runs the nt-only test."""
    # J95-F (W1, owner ruling 2026-12-05): libuv 1.52.1 src/win/fs.c `fs__scandir`, exactly:
    #   if (info->FileAttributes & FILE_ATTRIBUTE_DEVICE) dirent->d_type = UV__DT_CHAR;
    #   else if (info->FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) dirent->d_type = UV__DT_LINK;
    #   else if (info->FileAttributes & FILE_ATTRIBUTE_DIRECTORY) dirent->d_type = UV__DT_DIR;
    #   else dirent->d_type = UV__DT_FILE;
    # ANY reparse point is a link (a cloud placeholder, a dedup file, an app execution alias).
    attributes = getattr(entry.stat(follow_symlinks=False), "st_file_attributes", 0)
    if attributes & _FILE_ATTRIBUTE_DEVICE:
        return "other"
    if attributes & _FILE_ATTRIBUTE_REPARSE_POINT:
        return "link"
    if attributes & _FILE_ATTRIBUTE_DIRECTORY:
        return "dir"
    return "file"


def _dirent_kind(entry):
    if entry.is_symlink():
        return "link"
    if entry.is_dir(follow_symlinks=False):
        return "dir"
    if entry.is_file(follow_symlinks=False):
        return "file"
    return "other"


def _readdir_dirents(path):
    """`fs.readdirSync(path, {withFileTypes: true})`: a `Dirent` per entry in the directory's own
    order, each name decoded as `readdir_sync` decodes it (UTF-8 with U+FFFD; on Windows each lone
    surrogate U+FFFD)."""
    kind = _dirent_kind_nt if _os.name == "nt" else _dirent_kind
    with _os.scandir(path) as it:
        entries = [(entry.name, kind(entry)) for entry in it]
    if "".join(name for name, _ in entries).isascii():
        return [Dirent(name, kind) for name, kind in entries]
    if _os.name == "nt":
        return [
            Dirent("".join("�" if 0xD800 <= ord(c) <= 0xDFFF else c for c in name), kind)
            for name, kind in entries
        ]
    with _os.scandir(_os.fsencode(path)) as it:
        raw = [(entry.name, _dirent_kind(entry)) for entry in it]
    return [Dirent(name.decode("utf-8", "replace"), kind) for name, kind in raw]


def directory_entries(directory, *_):
    """`directoryEntries` (runtime-ts/src/mcp/identityseams.ts): name and kind of each entry, the
    name as `os.scandir` gives it (a byte that is not UTF-8 is U+DC80..U+DCFF)."""
    kind = _dirent_kind_nt if _os.name == "nt" else _dirent_kind
    with _os.scandir(_node_path(directory, "directoryEntries")) as it:
        return [[entry.name, kind(entry)] for entry in it]


def path_bytes(path, *_):
    """`pathBytes` (runtime-ts/src/mcp/identityseams.ts): `os.fsencode` under the G2 path policy."""
    return _hash_bytes(path)


def py_starts_with_space(s, *_):
    """`pyStartsWithSpace` (pysem.ts): `s[:1].isspace()`, an exact `bool` for a `str` (J94-5)."""
    if type(s) is not str:
        raise TypeError("crabpot: pyStartsWithSpace of anything but a string is outside the subset")
    return s[:1].isspace()


# ---------------------------------------------------------------- J94-7 (#316 G6): skilldraftcore


def tmpdir(*_):
    """`os.tmpdir()` (Node v26, lib/os.js): on POSIX the first of `TMPDIR`, `TMP`, `TEMP` that is
    set and not empty, else `/tmp`; one trailing `/` cut when the text is longer than one
    character. No writability test and no fallback (CPython's `tempfile.gettempdir` tries
    `TMPDIR`, `TEMP`, `TMP`, tests each by writing a file, then falls back to `/tmp`, `/var/tmp`
    and the working directory). Windows: `TEMP`, `TMP`, then `%SystemRoot%\\temp` (or
    `%windir%\\temp`), one trailing backslash cut unless it follows a drive's colon (unmeasured:
    no Windows host)."""
    env = _os.environ
    if _os.name == "nt":
        path = (
            env.get("TEMP")
            or env.get("TMP")
            or (env.get("SystemRoot") or env.get("windir") or "") + "\\temp"
        )
        if len(path) > 1 and path.endswith("\\") and not path.endswith(":\\"):
            path = path[:-1]
        return path
    path = env.get("TMPDIR") or env.get("TMP") or env.get("TEMP") or "/tmp"
    if len(path) > 1 and path.endswith("/"):
        path = path[:-1]
    return path


_MKDTEMP_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"


def mkdtemp_sync(prefix, *rest):
    """`fs.mkdtempSync(prefix)` (no options): libuv's `uv_fs_mkdtemp`, mkdtemp(3) of
    `prefix + "XXXXXX"`: six characters drawn from `[A-Za-z0-9]` replace the X's and the directory
    is made with mode 0o700 (under the umask), a name already taken drawn again; the path made is
    answered (the prefix as the OS received it, `_node_path`). Every other failure is raised as CPython's OSError for mkdir(2)'s errno (EACCES,
    ENOENT, ENOTDIR, ...), with the template as its filename, as Node's error names
    `mkdtemp '<prefix>XXXXXX'`; nothing is made. A NUL in the prefix is Node's TypeError
    (`ERR_INVALID_ARG_VALUE`, the argument named `prefix`). Options are outside the subset."""
    if rest and rest[0] is not _JS_UNDEFINED:
        raise TypeError("crabpot: fs.mkdtempSync with options is outside the subset")
    base = _node_path(prefix, "fs.mkdtempSync", "prefix")
    for _attempt in range(62**3):
        path = base + "".join(_secrets.choice(_MKDTEMP_LETTERS) for _ in range(6))
        try:
            _os.mkdir(path, 0o700)
        except FileExistsError:
            continue
        except OSError as error:
            raise OSError(error.errno, error.strerror, base + "XXXXXX") from None
        return path
    raise FileExistsError(_errno.EEXIST, _os.strerror(_errno.EEXIST), base + "XXXXXX")


# J94-8 (#316 G6: skillinstallcore, skillminecore, skillpromote generated).


def assign_own(target, source, *_):
    """`assignOwn(target, source)` (runtime-ts/src/pyjson.ts): Python's `dict.update(source)`, which
    it ports (every own key of `source` an own data property of `target`, `__proto__` a key like
    any other; an existing key keeps its place, a new one is appended). Plain objects only."""
    if not isinstance(target, dict) or not isinstance(source, dict):
        raise TypeError("crabpot: assignOwn of anything but two plain objects is outside the subset")
    target.update(source)
    return _JS_UNDEFINED


def py_cut(s, n, *_):
    """`pyCut` (runtime-ts/src/pysem.ts, J94-7P): CPython's `s[:n]` for an `int` `n` >= 0, the
    first `n` code points (a lone surrogate one of them), which `[...s].slice(0, n).join('')` ports;
    anything else refused (TypeError)."""
    if type(s) is not str or type(n) is not int or n < 0:
        raise TypeError("crabpot: pyCut of anything but a string and a count is outside the subset")
    return s[:n]


def py_lstrip(s, *_):
    """`pyLstrip` (runtime-ts/src/pysem.ts): CPython's `str.lstrip()` with no argument, which it
    ports; anything but a `str` refused (TypeError)."""
    if type(s) is not str:
        raise TypeError("crabpot: pyLstrip of anything but a string is outside the subset")
    return s.lstrip()


def path_is_absolute(p, *_):
    """`path.isAbsolute(p)`: lib/path.js. POSIX: the first character is `/`. Windows: the first
    character is `/` or `\\`, or a drive letter, `:` and one of them (`win32.isAbsolute`, ported
    statement for statement; CPython's `ntpath.isabs` changed its answer for `\\x` in 3.13, so it
    is not used)."""
    if type(p) is not str:
        raise TypeError("crabpot: path.isAbsolute of anything but a string is outside the subset")
    if _os.name != "nt":
        return p[:1] == "/"
    if not p:
        return False
    if p[0] in "/\\":
        return True
    return len(p) > 2 and p[0].isascii() and p[0].isalpha() and p[1] == ":" and p[2] in "/\\"


def symlink_sync(target, path, kind=_JS_UNDEFINED, *_):
    """`fs.symlinkSync(target, path, type)`: symlink(2) through `os.symlink` (on Windows `'dir'`
    is a directory link, `target_is_directory`, as libuv's `UV_FS_SYMLINK_DIR`; no junctions); a
    failure is CPython's OSError of the errno (EEXIST, ENOENT, EACCES, EPERM ...), Windows'
    ERROR_PRIVILEGE_NOT_HELD as the EPERM libuv maps it to."""
    if kind is not _JS_UNDEFINED and kind is not None and kind not in ("dir", "file"):
        raise TypeError("crabpot: fs.symlinkSync types other than dir/file are outside the subset")
    link = _node_path(path, "fs.symlinkSync", "path")
    try:
        _os.symlink(
            _node_path(target, "fs.symlinkSync", "target"), link, target_is_directory=kind == "dir"
        )
    except OSError as error:
        # Windows ERROR_PRIVILEGE_NOT_HELD (1314, CPython's errno EINVAL): libuv's UV_EPERM.
        if getattr(error, "winerror", None) == 1314:
            raise PermissionError(_errno.EPERM, _os.strerror(_errno.EPERM), link) from None
        raise
    return _JS_UNDEFINED


def readlink_sync(path, *rest):
    """`fs.readlinkSync(path)` (no options): readlink(2), the link's bytes decoded as Node decodes
    a name (UTF-8, one U+FFFD per invalid subpart; on Windows any lone surrogate U+FFFD); a failure
    is CPython's OSError (EINVAL for a path that is no link)."""
    if rest and rest[0] is not _JS_UNDEFINED:
        raise TypeError("crabpot: fs.readlinkSync options are outside the subset")
    p = _node_path(path, "fs.readlinkSync")
    if _os.name == "nt":
        # J95-F (W3, owner ruling 2026-12-05): libuv's `fs__readlink_handle` answer (`\\??\\`
        # stripped from a drive-letter target, `\\??\\UNC\\` read as `\\\\`), where CPython's
        # `os.readlink` answers `\\\\?\\C:\\t`. A reparse point it does not read is EINVAL
        # (`ERROR_SYMLINK_NOT_SUPPORTED`; unmeasured on Windows).
        _os.lstat(p)  # a missing path fails as CPython words it
        target = _nt_readlink(p)
        if target is None:
            raise OSError(_errno.EINVAL, "Invalid argument", p)
        return "".join("�" if 0xD800 <= ord(c) <= 0xDFFF else c for c in target)
    return _os.readlink(_os.fsencode(p)).decode("utf-8", "replace")


def is_os_error(e, *_):
    """`isOsError(e)` (runtime-ts/src/oserror.ts): `e instanceof Error` with a string `code`. An fs
    failure is CPython's OSError here, every one an OS error (a Node fs failure always carries a
    `code`; an OSError with no errno CPython names comes only from a hand-written seam, and the
    hand-written modules caught every OSError); a JS Error a compiled module or an adapter raised (`_JsError`, Node's
    `ERR_INVALID_ARG_VALUE` TypeError among them) carries its own `code`. Anything else is no OS
    error."""
    if isinstance(e, OSError):
        return True
    if isinstance(e, _JsError):
        return isinstance(e.__dict__.get("code"), str)
    return False


# J97-2 (#316 G9): the update check's seams (`runtime-ts/src/updateseams.ts`, not compiled).
# The hand-written `bantamkit/updatecheck.py`'s own calls, with U1-U4 (J97-1) as the owner ruled
# them on 2026-12-10 (J97-L): NaN / Infinity unreadable (U1 as Node), one whitespace set (U2 as
# Node, U3 as Python), and no raise (U4): since #316 J103-A3 a record nested past `PARSE_JSON_DEPTH`
# is unreadable, decided by the generated `loadRecord` before this seam's parse.

#: `RECORD_KEY`: the record key this runtime reads (ruled, J57-5); Node reads `npm`.
UC_RECORD_KEY = "pypi"


def _read_at_most(path, most):
    """The text of a regular file, a BOM dropped; `None` when it holds more than `most` bytes."""
    with open(path, encoding="utf-8-sig", opener=_regular_opener) as handle:
        return None if _os.fstat(handle.fileno()).st_size > most else handle.read()


def uc_read_record_text(path, most, *_):
    """`readRecordText(path, most)` -> `[found, text]`: the hand-written `load_record`'s read,
    `Path(path).read_text(encoding='utf-8-sig')`. Nothing there (`FileNotFoundError`,
    `NotADirectoryError`) is `[False, None]`; any other `OSError`, and a `ValueError`
    (`UnicodeDecodeError`, an embedded NUL), is `[True, None]`, and so is what is no regular file or
    holds more than `most` bytes."""
    try:
        text = _read_at_most(path, most)
    except (FileNotFoundError, NotADirectoryError):
        return [False, None]
    except (OSError, ValueError):
        return [True, None]
    return [True, text]


def _uc_no_constant(name):
    raise ValueError(f"{name} is not JSON")


def uc_parse_record_text(text, *_):
    """`parseRecordText(text)` -> `[parsed, value]`: the hand-written `load_record`'s parse,
    `stdlib312.json_loads(text)`, with `NaN`, `Infinity` and `-Infinity` refused (U1, as
    `JSON.parse`), and `[False, None]` for a text the parser raises `ValueError` or
    `RecursionError` on (U4: neither runtime raises). The depth is the generated `loadRecord`'s
    (`PARSE_JSON_DEPTH`, #316 J103-A3), checked before this is called; `RecursionError` stays
    caught as the backstop."""
    try:
        return [True, _stdlib312().json_loads(text, parse_constant=_uc_no_constant)]
    except (ValueError, RecursionError):
        return [False, None]


def uc_update_command(*_):
    """`updateCommand()`: `bantamkit.updatecheck.update_command()` (this interpreter, absolute),
    read at call time, so a caller who rebinds it there is answered as the hand-written `decide`
    answered; outside the package, the same sentence."""
    try:
        from .. import updatecheck as module
    except ImportError:
        import sys as _sys

        return f'"{_sys.executable}" -E -P -m bantamkit.mcpserver --update'
    return module.update_command()


# J97-3 (#316 G9): the mcp report's seams (`runtime-ts/src/mcpreportseams.ts`), where each runtime
# answers from its own library: the read, the JSON parse (a line past the parser's limit counted,
# M2), the sort, the tuple key (P1) and the platform. The line and number policy is
# `mcpreportpolicy.ts`, compiled; the stamp's parser is a row for speed.

_MR_TS = _re.compile(
    r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})\.([0-9]{3})Z$"
)


def mr_read_log_text(path, *_):
    """`readLogText(path)`: the hand-written scans' read of a regular file, `open(path, encoding="utf-8",
    errors="replace")` (universal newlines, one U+FFFD per undecodable subpart); `None` where it
    raises `OSError`, which the scans skipped. Anything else raises out of the scan as it did."""
    try:
        with open(path, encoding="utf-8", errors="replace", opener=_regular_opener) as handle:
            return handle.read()
    except OSError:
        return None


def mr_loads_or_null(text, *_):
    """`loadsOrNull(text)`: the hand-written line parsers' `stdlib312.json_loads(text)`; `None` where
    it raises `ValueError` or `RecursionError` (a line nested past the interpreter's limit is
    counted, M2 ruled as Node; it raised out of the report until J97-L)."""
    try:
        return _stdlib312().json_loads(text)
    except (ValueError, RecursionError):
        return None


_MR_DAYS_BEFORE_MONTH = (0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334)


def mr_timestamp_ms(text, *_):
    """`timestampMs(text)`: the hand-written `parse_timestamp`, whole: its match (ASCII digits
    since J97-L, M1 ruled as Node; `\\d` took any decimal digit), `int()` of each group, and its
    integer arithmetic; `None` where it does not match or a field is out of range."""
    m = _MR_TS.match(text)
    if m is None:
        return None
    year, month, day, hour, minute, second, milli = (int(part) for part in m.groups())
    if not (1 <= month <= 12) or not (1 <= day <= 31) or hour > 23 or minute > 59 or second > 60:
        return None
    years = year - 1970
    leaps = ((year - 1) // 4 - 492) - ((year - 1) // 100 - 19) + ((year - 1) // 400 - 4)
    days = years * 365 + leaps + _MR_DAYS_BEFORE_MONTH[month - 1] + (day - 1)
    if month > 2 and (year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)):
        days += 1
    return ((days * 24 + hour) * 60 + minute) * 60000 + second * 1000 + milli


def mr_sorted_by(items, key, *_):
    """`sortedBy(items, key)`: `sorted(items, key=key)`, the order the hand-written module sorted
    by: each key a list of numbers and strings compared by Python's rules (numbers by value,
    exactly; strings by code point), stable."""
    return sorted(items, key=key)


def mr_pair_key(a, b, *_):
    """`pairKey(a, b)`: the tuple `(a, b)` the hand-written module keyed its queues and buckets by
    (P1: Node's NUL-joined string merges two pairs whose parts hold a NUL)."""
    return (a, b)


def mr_host_platform(*_):
    """`hostPlatform()`: `sys.platform`, the hand-written default."""
    import sys as _sys

    return _sys.platform


# J97-4 (#316 G9): the seams of the host installer (`runtime-ts/src/hostinstallseams.ts` and, since
# J105-PT16, `hostfileseams.ts`; not compiled). Each asks a library of Python's, or a launcher
# function of the `bantamkit.hostinstall` shim, read there at call time. The host file's rules are
# generated (`hostfile.py`).

_HOSTINSTALL = None


def _hostinstall():
    """`bantamkit.hostinstall`, the shim that holds the hand-written halves (looked up once)."""
    global _HOSTINSTALL
    if _HOSTINSTALL is None:
        try:
            from .. import hostinstall as module
        except ImportError:
            import bantamkit.hostinstall as module
        _HOSTINSTALL = module
    return _HOSTINSTALL


def hi_home_dir(*_):
    """`homeDir()`: the shim's `_home()` (`Path.home()`; a test may replace it), as a `str`."""
    return str(_hostinstall()._home())


def hi_parse_host_text(text, *_):
    """`parseHostText(text)`: `json.loads(text)`, tagged. Unlike `parse_json_host_depth`, each refusal
    is one a compiled `catch` sees: past the recursion limit (CPython 3.11 counts the caller's
    frames) the RangeError Node throws past its stack, and an int past 4,300 digits the builtin
    `ValueError`."""
    try:
        return _tagged(_stdlib312().json_loads(text))
    except _json.JSONDecodeError as error:
        raise PyJSONDecodeError(str(error)) from None
    except ValueError as error:
        raise PyBuiltinValueError(str(error)) from None
    except RecursionError:
        raise _JsRangeError("Maximum call stack size exceeded") from None


def ix_entry_mode(path, *_):
    """`entryMode(path)`: `st_mode` of `os.lstat(path)`; -1 when nothing can be seen there."""
    try:
        return _os.lstat(_node_path(path, "fs.lstatSync")).st_mode
    except OSError:
        return -1


def ix_give_permissions(path, mode, *_):
    """`givePermissions(path, mode)`: `os.chmod`; a filesystem that keeps none may refuse."""
    try:
        _os.chmod(_node_path(path, "fs.chmodSync"), mode)
    except OSError:
        pass
    return _JS_UNDEFINED


def ix_error_at(error, path, *_):
    """`errorAt(error, path)`: the same `OSError` naming `path`; one that names no file is itself."""
    if error.filename is None:
        return error
    winerror = getattr(error, "winerror", None)
    return OSError(error.errno, error.strerror, path, winerror)


def hi_mode_of(path, *_):
    """`modeOf(path)`: the permission bits of `os.stat(path)`."""
    return _stat.S_IMODE(_os.stat(path).st_mode)


def hi_carry_mode(source, target, *_):
    """`carryMode(from, to)`: `os.chmod(to, <from's permission bits>)`."""
    _os.chmod(target, hi_mode_of(source))
    return _JS_UNDEFINED


def hi_copy_aside(source, target, *_):
    """`copyAside(source, target)`: `shutil.copy2`; `None`, or `str()` of the `OSError`.

    The copy holds the user's keys and `copy2` sets its mode last, so it is made first, by this call
    alone, readable by its owner only. A copy that fails is removed."""
    import shutil as _shutil

    try:
        _os.close(_os.open(target, _os.O_WRONLY | _os.O_CREAT | _os.O_EXCL, 0o600))
    except OSError as error:
        try:
            open(source, "rb").close()  # `copy2` opens it first: its error is the one to say
        except OSError as opened:
            return str(opened)
        return str(error)
    whole = False
    try:
        _shutil.copy2(source, target)
        whole = True
    except OSError as error:
        return str(error)
    finally:
        if not whole:
            try:
                _os.unlink(target)
            except OSError:
                pass
    return None


def hi_replaced_read(path, *_):
    """`replacedRead(path)`: `None` while `_read_config` is the shim's own; the answer of one a test put
    there, tagged by the shim's `_tag`, which carries a value no JSON text holds as it is."""
    module = _hostinstall()
    reader = module._read_config
    if reader is module._READ_CONFIG:
        return None
    return module._tag(reader(_pathlib.Path(path)), {})


def hi_replaced_write(path, data, *_):
    """`replacedWrite(path, data)`: false while both `_read_config` and `_write_config` are the shim's
    own; else the shim's `_write_config` is handed the value untagged (a replaced reader's answer may
    hold a `set` or a `tuple`, which `json.dumps` there refuses or writes)."""
    module = _hostinstall()
    writer = module._write_config
    if writer is module._WRITE_CONFIG and module._read_config is module._READ_CONFIG:
        return False
    writer(_pathlib.Path(path), _hi_plain(data))
    return True


def hi_run_claude(argv, *_):
    """`runClaude(argv)`: `claude <argv>` found by `shutil.which` on the absolute entries of `PATH` and
    run to its end in `elsewhere()`. `encoding` is named
    because `text=True` alone decodes with the locale's (cp874 on a Windows console)."""
    import shutil as _shutil
    import subprocess as _subprocess

    from . import gitsafe

    env = gitsafe.program_env()
    ran = {"found": False, "program": "claude", "failure": None, "status": None, "stdout": "", "stderr": ""}
    binary = _shutil.which("claude", path=env.get("PATH"))
    if binary is None:
        return ran
    ran.update(found=True, program=binary)
    try:
        done = _subprocess.run(
            [binary, *argv],
            cwd=gitsafe.elsewhere(),
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
    except OSError as error:
        ran["failure"] = str(error)
        return ran
    ran.update(status=done.returncode, stdout=done.stdout, stderr=done.stderr)
    return ran


def _hi_plain(item):
    # `_untagged`, or where the value holds what the shim's `_tag` carried as it is (an "opaque"
    # value of a replaced reader's answer, `hi_replaced_read`), the shim's `_untag`, which hands it on.
    try:
        return _untagged(item)
    except TypeError:
        return _hostinstall()._untag(item, {})


def hi_path_exists(path, *_):
    """`pathExists(path)`: `stdlib312.path_exists(Path(path))`, the hand-written `_hook_plan`'s test
    (3.12 re-raises EACCES; the read refuses it first since J97-L, D11)."""
    return bool(_stdlib312().path_exists(_pathlib.Path(path)))


def hi_own_command(*_):
    """`ownCommand(options)`: the hand-written `this_command()` (the name tests patch), as
    `{command, args, note}`. Ruled per runtime; Node's options are its own."""
    host = _hostinstall()
    command, extra = host.this_command()
    return {"command": command, "args": extra, "note": host._command_note(command, extra)}


def hi_own_hook_command(*_):
    """`ownHookCommand(options)`: the hand-written `_own_hook_command()`."""
    return _hostinstall()._own_hook_command()


def hi_older_commands(*_):
    """`olderCommands(options)`: the hand-written `_older_commands()`, as `{command, args}` items:
    the commands an older release of this package wrote for the launcher running now (#316
    J103-A5; from a virtual environment, the base interpreter `this_command()` named until J97-L).
    Node's is empty."""
    older = _hostinstall()._older_commands()
    return [{"command": command, "args": list(args)} for command, args in older]


def hi_hook_line(command, args, *_):
    """`hookLine(command, args)`: the hand-written `hook_command(command, args)`, `shlex.join`."""
    return _hostinstall().hook_command(command, args)


def hi_same_entry(existing, wanted, *_):
    """`sameEntry(existing, wanted)`: the hand-written `existing == wanted`."""
    return bool(_hi_plain(existing) == wanted)


def hi_entry_text(existing, *_):
    """`entryText(existing)`: `json.dumps(existing, sort_keys=True)`."""
    return _hi_sorted_text(_hi_plain(existing))


def hi_wanted_text(wanted, *_):
    """`wantedText(wanted)`: `json.dumps(wanted, sort_keys=True)`."""
    return _hi_sorted_text(wanted)


def _hi_sorted_text(value):
    return _json.dumps(value, sort_keys=True)


def hi_lift(value, *_):
    """`lift(value)`: the dict itself, as the file's value (tagged as `json.loads` types it)."""
    return _tagged(value)


def hi_truthy(value, *_):
    """`truthy(value)`: `bool(value)`, Python's truthiness."""
    return bool(value)


def hi_kept_prefix(home=_JS_UNDEFINED, *_):
    """`keptPrefix(home?)`: Node-only (no Python kept install); `<home>/.bantamkit/mcp`."""
    return _os.path.join(homedir() if home is _JS_UNDEFINED else home, ".bantamkit", "mcp")


def hi_kept_cli(prefix=_JS_UNDEFINED, *_):
    """`keptCli(prefix?)`: Node-only; `<prefix>/node_modules/bantamkit-mcp/dist/cli.js`."""
    root = hi_kept_prefix() if prefix is _JS_UNDEFINED else prefix
    return _os.path.join(root, "node_modules", "bantamkit-mcp", "dist", "cli.js")


# J105-PT26 (#316): the one seam of `selfupdatecore.ts` (`runtime-ts/src/selfupdateseams.ts`).


def su_parse_index_text(text, *_):
    """`parseIndexText(text)` -> `[parsed, value]`: `stdlib312.json_loads(text)`, `[False, None]`
    where it raises `ValueError` or `RecursionError`."""
    try:
        return [True, _stdlib312().json_loads(text)]
    except (ValueError, RecursionError):
        return [False, None]


# J103-D5 (#316 G11): `contractseams.ts`, the CPython builtins `contractrender.ts` applies to a
# caller's values. Each Python half IS the builtin, so every answer and refusal is CPython's own.


def cr_str(value, *_):
    """`pyStr(v)`: `str(v)` (a field of a contract template, `format(v, "")` for every builtin)."""
    return str(value)


def cr_bool(value, *_):
    """`pyBool(v)`: `bool(v)`."""
    return bool(value)


def cr_iter(value, *_):
    """`pyIter(v)`: `list(v)` (a dict its keys, a string its code points)."""
    return list(value)


def cr_len(value, *_):
    """`pyLen(v)`: `len(v)`."""
    return len(value)


def cr_item(value, key, *_):
    """`pyItem(v, key)`: `v[key]`."""
    return value[key]


def cr_get(value, key, fallback, *_):
    """`pyGet(v, key, fallback)`: `v.get(key, fallback)`."""
    return value.get(key, fallback)


def cr_hashable(value, *_):
    """`pyHashable(v)`: `hash(v)` (a dict key, `dict.pop`), its answer unused."""
    hash(value)


def cr_add(left, right, *_):
    """`pyAdd(a, b)`: `a + b`."""
    return left + right


def cr_sub(left, right, *_):
    """`pySub(a, b)`: `a - b`."""
    return left - right


def cr_eq(left, right, *_):
    """`pyEq(a, b)`: `a == b`, as the `if` that reads it takes it."""
    return bool(left == right)


def cr_int(value, *_):
    """`pyInt(v)`: `int(v)`."""
    return int(value)


def cr_str_join(separator, items, *_):
    """`pyStrJoin(sep, items)`: `sep.join(items)`."""
    return separator.join(items)


def cr_unpack3(value, *_):
    """`pyUnpack3(v)`: `a, b, c = v`, as a list of the three."""
    first, second, third = value
    return [first, second, third]


def cr_json_dumps(value, *_):
    """`pyJsonDumps(v)`: `json.dumps(v)`."""
    return _json.dumps(value)


# ---------------------------------------- J103-D6 (#316 G11): schema_error and the schema check


class PyJsonSchemaRefusal(_JsError):
    """`PyJsonSchemaRefusal` (runtime-ts/src/pyjsonschema.ts): a schema the validator will not
    resolve, ANSWERED as its sentence by the compiled `schema_error` (#125)."""

    _js_name = "PyJsonSchemaRefusal"
    name = "PyJsonSchemaRefusal"


class PyBuiltinValueError(_JsError, ValueError):
    """`PyBuiltinValueError` (runtime-ts/src/contractseams.ts): CPython's `ValueError` with JS's
    Error face (J103-D6, C10), so a compiled `catch` holds it and `except ValueError` outside holds
    it; its class name is `ValueError`. `extract_json`'s `no JSON object found in output`, and the
    `ValueError` (not a `JSONDecodeError`) CPython's JSON decoder raises, carried as `python_error`."""

    _js_name = "PyBuiltinValueError"
    name = "ValueError"

    def __reduce__(self):
        # J103-DX (F2): `pickle` finds a class by `__module__` and `__name__`, which name the
        # builtin here, so the default reduction is refused; pickle as the builtin it stands for,
        # with the same `args` (and so the same `str()` and `repr()`), as 0.40's builtin pickled.
        return (ValueError, self.args)


PyBuiltinValueError.__module__ = "builtins"
PyBuiltinValueError.__name__ = PyBuiltinValueError.__qualname__ = "ValueError"


def _json_value_error(error):
    # A `ValueError` out of `json` as the compiled code catches it: `PyJSONDecodeError` for a
    # malformed text, `PyBuiltinValueError` for any other (an int past 4,300 digits), each carrying
    # CPython's error as `python_error`.
    wrapped = (
        PyJSONDecodeError(str(error))
        if isinstance(error, _json.JSONDecodeError)
        else PyBuiltinValueError(str(error))
    )
    wrapped.python_error = error
    return wrapped


def cr_json_loads(text, *_):
    """`pyJsonLoads` (runtime-ts/src/contractseams.ts): `json.loads(text)` as `schema_error` read a
    model's output (`stdlib312.json_loads`, CPython's own depth), as a `JsonDocument`: the value
    itself (J103-D7; no compiled code reads into one, and `cr_document_failure` hands it to
    `jsonschema` as it is)."""
    try:
        return _stdlib312().json_loads(text)
    except ValueError as error:
        raise _json_value_error(error) from None


def cr_json_document(value, *_):
    """`jsonDocument` (runtime-ts/src/contractseams.ts, J103-D7): a decoded `PyValue` as a
    `JsonDocument`, the value untagged (what `cr_json_loads` holds for the same text)."""
    return _untagged(value)


def cr_document_failure(document, schema, draft, *_):
    """`documentFailure` (runtime-ts/src/contractseams.ts, J103-D7): `schema_failure` over a
    `JsonDocument`, which is the untagged instance itself: `contract._schema_failure` over it and
    the untagged schema, the error `best_match` chooses as `{path, message, instance}` (the
    instance tagged), or None."""
    from ..contract import _schema_failure

    found = _schema_failure(document, _untagged(schema), draft)
    if found is None:
        return None
    path, message, value = found
    return {"path": path, "message": message, "instance": _tagged(value)}


# J103-D7: one decoder for every call (`raw_decode` keeps no state between calls).
_RAW_DECODER = _json.JSONDecoder()


def raw_decode(text, *_):
    """`rawDecode` (runtime-ts/src/pyjson.ts): `json.JSONDecoder().raw_decode(text)` as
    `extract_json` calls it (`stdlib312.json_raw_decode`), the value tagged as `parse_json` tags
    it; a malformed text is `PyJSONDecodeError` carrying CPython's error, any other `ValueError`
    (an int past 4,300 digits) the builtin, as `json` raises it."""
    if not isinstance(text, str):
        raise TypeError("crabpot: rawDecode of anything but a string is outside the subset")
    try:
        value, end = _stdlib312().json_raw_decode(_RAW_DECODER, text)
    except ValueError as error:
        raise _json_value_error(error) from None
    return [_tagged(value), end]


def py_re_pattern_error(pattern, *_):
    """`pyRePatternError` (runtime-ts/src/pyjsonschema.ts): `contract._re_pattern_error`, the
    message `re.compile` refuses `pattern` with, or None (FORCED: `re` against its port)."""
    from ..contract import _re_pattern_error

    return _re_pattern_error(pattern)


def py_re_pattern_unsupported(pattern, *_):
    """`pyRePatternUnsupported` (runtime-ts/src/pyjsonschema.ts): `contract._pattern_unsupported`
    (FORCED: `re` against its port)."""
    from ..contract import _pattern_unsupported

    return _pattern_unsupported(pattern)


def schema_failure(instance, schema, draft, *_):
    """`schemaFailure` (runtime-ts/src/pyjsonschema.ts): `contract._schema_failure`, the
    `jsonschema` engine over the untagged instance and schema (FORCED: the library against its
    port); the error `best_match` chooses as `{path, message, instance}` (the instance tagged), or
    None."""
    from ..contract import _schema_failure

    found = _schema_failure(_untagged(instance), _untagged(schema), draft)
    if found is None:
        return None
    path, message, value = found
    return {"path": path, "message": message, "instance": _tagged(value)}


# #351 (J101-1): runtime-ts/src/lockhost.ts, what the checkpoint lock asks of the host.


def lock_host_name(*_):
    """`lockHostName` (lockhost.ts): `os.hostname()`, which is gethostname(2), as
    `socket.gethostname()` is; '' when it fails."""
    import socket as _socket

    try:
        return _socket.gethostname()
    except OSError:
        return ""


def pid_alive(pid, *_):
    """`pidAlive` (lockhost.ts): `kill(pid, 0)` — False only for ESRCH, True for a process that
    exists (EPERM included), None when nothing can be said: Windows (where `os.kill` would
    TERMINATE the process, so it is never called there) or a pid outside 1..2**31-1."""
    if _os.name == "nt":
        return None
    if isinstance(pid, bool) or not isinstance(pid, (int, float)) or pid != int(pid):
        return None
    pid = int(pid)
    if pid <= 0 or pid > 2147483647:
        return None
    try:
        _os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return None
    return True


_LOCK_BEATS = {}
_LOCK_BEAT_COUNT = [0]


def beat_start(lock, every_ms, *_):
    """`beatStart` (lockhost.ts): a daemon thread that sets `lock`'s mtime to now every
    `every_ms` until `beat_stop`, so a live holder is never older than the stale window however
    long its clock-out takes; Node runs the same loop on a worker thread. A handle, 0 for none."""
    import threading as _threading

    if isinstance(every_ms, bool) or not isinstance(every_ms, (int, float)) or not every_ms >= 1:
        return 0
    stop = _threading.Event()
    seconds = int(every_ms) / 1000

    def beat():
        while not stop.wait(seconds):
            try:
                _os.utime(lock)
            except OSError:
                pass

    _threading.Thread(target=beat, name="bantamkit-lock-beat", daemon=True).start()
    _LOCK_BEAT_COUNT[0] += 1
    handle = _LOCK_BEAT_COUNT[0]
    _LOCK_BEATS[handle] = stop
    return handle


def beat_stop(handle, *_):
    """`beatStop` (lockhost.ts): stop the beat `handle` started; any other handle does nothing."""
    stop = _LOCK_BEATS.pop(handle, None)
    if stop is not None:
        stop.set()
    return _JS_UNDEFINED


# #375 (J105-BA10A): runtime-ts/src/workflow/host.ts, what the workflow tools ask of the operating
# system. `None` is "cannot tell", and nothing here raises: the callers delete files, and never on a
# None. Every body follows host.ts statement for statement; the comments there say why, the ones
# here only where CPython differs.

_WF_COMMAND_MS = 30_000
_WF_REMOVE_MS = 300_000
_WF_MAX_OUTPUT = 256 * 1024 * 1024
_WF_PROC = "/proc"
_WF_STATE = (".workflow", ".shiftwork", ".workflow-jobs")
# What libuv calls ENOENT on Windows and CPython gives another errno: a bad name, no such drive, ...
_WF_WIN_GONE = frozenset({2, 3, 15, 123, 126, 203, 267, 4392})
# libuv's EBUSY, EPERM and EACCES there.
_WF_WIN_BUSY = frozenset({5, 32, 33, 231, 740, 1314, 1920})
_WF_RM_RETRY = frozenset(
    {_errno.EBUSY, _errno.EMFILE, _errno.ENFILE, _errno.ENOTEMPTY, _errno.EPERM}
)


def _wf_windows():
    return _sys.platform == "win32"


def _wf_gone(error):
    """Does Node call this error ENOENT?"""
    return (
        getattr(error, "errno", None) == _errno.ENOENT
        or getattr(error, "winerror", None) in _WF_WIN_GONE
    )


def _wf_path(p):
    return _node_path(p, "workflow/host.ts")


def _wf_is_folder(st):
    # a junction is `S_IFDIR` to CPython and a link to Node
    return _stat.S_ISDIR(st.st_mode) and not _nt_link(st)


def _wf_read(p):
    with open(p, "rb") as file:
        return file.read().decode("utf-8", "replace")


def _wf_read_regular(p):
    """`readFile` (host.ts): a regular file up to 1 MB."""
    with open(p, "rb", opener=_regular_opener) as file:
        if _os.fstat(file.fileno()).st_size > 1_000_000:
            raise OSError(_errno.EFBIG, "Too large", p)
        return file.read().decode("utf-8", "replace")


def _wf_run(argv, env, timeout):
    """`run`: `(code, out, err)`; None when it did not start, was stopped, or ran out of time."""
    try:
        done = _spawn_capped([_os_text(a) for a in argv], None, env, timeout, _WF_MAX_OUTPUT)
    except ValueError:  # a NUL in an argument
        return None
    if done["error"] is not _JS_UNDEFINED or done["status"] is None:
        return None
    out, err = (bytes(done[k]).decode("utf-8", "replace") for k in ("stdout", "stderr"))
    return done["status"], out, err


def _wf_system(places, args):
    for place in places:
        if place.startswith("/") and not _os.path.exists(place):
            continue
        from . import gitsafe

        found = place
        if not place.startswith("/"):
            found = gitsafe.find_program(place, _os.environ.get("PATH", ""), "")
        env = {**gitsafe.program_env(), "LC_ALL": "C"}
        return None if found is None else _wf_run([found, *args], env, _WF_COMMAND_MS)
    return None


def _wf_git(folder, args, more=None):
    """`git` (host.ts): as `gitStart` lets it run in the folder."""
    from . import gitsafe

    program, start = gitsafe.git_program(), gitsafe.git_start(folder)
    if program is None or start is None:
        return None
    asked = [program, *start["args"], "-C", folder, *args]
    return _wf_run(asked, {**start["env"], **(more or {})}, _WF_COMMAND_MS)


def _wf_no_repository(folder, ran):
    return (
        ran[0] == 128
        and "not a git repository (or any" in ran[2]
        and wf_path_kind(f"{folder}/.git") == "missing"
    )


def _wf_no_files(folder, ran):
    return _wf_no_repository(folder, ran) or (
        ran[0] == 128
        and ("must be run in a work tree" in ran[2] or "cannot use bare repository" in ran[2])
    )


def _wf_line(text):
    """`text.replace(/\\r?\\n$/, '')`: JS's `$` is the very end, Python's also before a last LF."""
    if not text.endswith("\n"):
        return text
    return text[:-2] if text.endswith("\r\n") else text[:-1]


def wf_file_size(p, *_):
    """`fileSize` (host.ts)."""
    try:
        st = _os.stat(_wf_path(p))
    except (OSError, ValueError, _JsTypeError):
        return None
    if _stat.S_ISDIR(st.st_mode):
        return None
    return st.st_size if _stat.S_ISREG(st.st_mode) else -1


def wf_private_folder(p, *_):
    """`privateFolder` (host.ts)."""
    try:
        p = _wf_path(p)
        _os.makedirs(_os.path.dirname(p), exist_ok=True)
        try:
            _os.mkdir(p, 0o700)
        except FileExistsError:
            pass
        st = _os.lstat(p)
        if not _wf_is_folder(st):
            return False
        if _wf_windows():
            return True
        if st.st_uid != _os.getuid():
            return False
        if st.st_mode & 0o077:
            _os.chmod(p, 0o700)
        return True
    except (OSError, ValueError, _JsTypeError):
        return False


def wf_save_private(p, text, *_):
    """`savePrivate` (host.ts)."""
    temp = None
    try:
        name = f"{_wf_path(p)}.{_os.getpid()}.{_secrets.token_hex(4)}.tmp"
        data = text.encode("utf-8")
        flags = _os.O_WRONLY | _os.O_CREAT | _os.O_EXCL | getattr(_os, "O_BINARY", 0)
        fd = _os.open(name, flags, 0o600)
        temp = name
        with open(fd, "wb") as file:
            file.write(data)
            file.flush()
            _uv_fsync(file.fileno())
        _replace(temp, _wf_path(p))
        return True
    except (OSError, ValueError, _JsTypeError):
        if temp is not None:
            try:
                _os.unlink(temp)
            except OSError:
                pass
        return False


def _wf_windows_memory():
    """`(total, available)` bytes: GlobalMemoryStatusEx, which libuv asks too."""
    import ctypes

    class Status(ctypes.Structure):
        _fields_ = [("length", ctypes.c_uint32), ("load", ctypes.c_uint32)] + [
            (name, ctypes.c_uint64) for name in ("total", "free", "tp", "fp", "tv", "fv", "xv")
        ]

    status = Status()
    status.length = ctypes.sizeof(Status)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        return 0, 0
    return status.total, status.free


def wf_free_disk(folder, *_):
    """`freeDisk` (host.ts): `f_bavail` counts fragments. statvfs(3)'s counts have 32 bits on macOS:
    past 16 TB the answer may be too small."""
    try:
        at = _os.path.abspath(folder) if _wf_windows() else path_resolve(folder)
    except (OSError, ValueError):
        return None
    while True:
        try:
            if _wf_windows():
                import shutil

                return shutil.disk_usage(_wf_path(at)).free
            s = _os.statvfs(_wf_path(at))
            return s.f_bavail * s.f_frsize
        except (OSError, ValueError, _JsTypeError) as error:
            up = path_dirname(at)
            if not _wf_gone(error) or up == at:
                return None
            at = up


def wf_free_memory(*_):
    """`freeMemory` (host.ts)."""
    if _wf_windows():
        return _wf_windows_memory()[1]
    if _sys.platform == "linux":
        try:
            m = _re.search(
                r"^MemAvailable:\s+([0-9]+) kB$", _wf_read(f"{_WF_PROC}/meminfo"), _re.MULTILINE
            )
        except OSError:
            return None
        return None if m is None else int(m[1]) * 1024
    if _sys.platform != "darwin":
        return None
    ran = _wf_system(["/usr/bin/vm_stat", "vm_stat"], [])
    if ran is None or ran[0] != 0:
        return None
    size = _re.search(r"page size of ([0-9]+) bytes", ran[1])
    pages = 0
    for name in ("free", "inactive", "purgeable"):
        m = _re.search(rf"^Pages {name}:\s+([0-9]+)\.$", ran[1], _re.MULTILINE)
        if m is None:
            return None
        pages += int(m[1])
    return None if size is None else pages * int(size[1])


def wf_total_memory(*_):
    """`totalMemory` (host.ts): `os.totalmem()`, 0 when it cannot tell; libuv reads MemTotal on
    Linux and `hw.memsize` on macOS, which sysconf(3) divides by the page size."""
    if _wf_windows():
        return _wf_windows_memory()[0]
    if _sys.platform == "linux":
        try:
            m = _re.search(r"^MemTotal:\s+([0-9]+) kB$", _wf_read(f"{_WF_PROC}/meminfo"), _re.MULTILINE)
            if m is not None:
                return int(m[1]) * 1024
        except OSError:
            pass
    try:
        return max(0, _os.sysconf("SC_PHYS_PAGES") * _os.sysconf("SC_PAGE_SIZE"))
    except (OSError, ValueError):
        return 0


def wf_idle_cpu(*_):
    """`idleCpu` (host.ts). Not `os.cpu_count()`, which `PYTHON_CPU_COUNT` changes."""
    if _wf_windows():
        return None
    try:
        cpus = _os.sysconf("SC_NPROCESSORS_ONLN")
        load = _os.getloadavg()[0]
    except (OSError, ValueError):
        return None
    if cpus <= 0:
        return None
    return min(100, max(0, _math.floor(100 * (1 - load / cpus))))


def wf_path_kind(p, *_):
    """`pathKind` (host.ts)."""
    try:
        st = _os.lstat(_wf_path(p))
    except (OSError, ValueError, _JsTypeError) as error:
        gone = _wf_gone(error) or getattr(error, "errno", None) == _errno.ENOTDIR
        return "missing" if gone else None
    if _nt_link(st):
        return "link"
    return "folder" if _stat.S_ISDIR(st.st_mode) else "file"


def wf_file_id(p, *_):
    """`fileId` (host.ts). Compared only with ids of this process."""
    try:
        st = _os.stat(_wf_path(p))
    except (OSError, ValueError, _JsTypeError):
        return None
    return f"{st.st_dev}:{st.st_ino}"


def _wf_statx_born(p):
    """The birth time in ns as statx(2) gives it; 0 when the disk has none, or the C library no statx."""
    try:
        import ctypes as _ctypes
        import struct as _struct

        statx = _ctypes.CDLL(None).statx
    except (AttributeError, ImportError):
        return 0
    room = _ctypes.create_string_buffer(256)
    # AT_FDCWD, AT_SYMLINK_NOFOLLOW, STATX_BTIME
    if statx(-100, _os.fsencode(p), 0x100, 0x800, room) != 0:
        return 0
    seconds, more = _struct.unpack_from("=qI", room.raw, 80)
    return seconds * 10**9 + more if _struct.unpack_from("=I", room.raw)[0] & 0x800 else 0


def wf_born_after(p, at, *_):
    """`bornAfter` (host.ts)."""
    try:
        p = _wf_path(p)
        if _sys.platform.startswith("linux"):
            _os.lstat(p)
            born = _wf_statx_born(p)
            if born == 0:
                return None
        else:
            st = _os.lstat(p)
            # macOS gives a float, exact to less than a microsecond
            born = getattr(st, "st_birthtime_ns", None)
            born = _math.floor(st.st_birthtime * 1e6) * 1000 if born is None else born
    except (OSError, ValueError, AttributeError, ImportError, _JsTypeError):
        return False
    return born % 10**9 != 0 and at < born // 10**6 <= _time.time() * 1000


def wf_device_of(p, *_):
    """`deviceOf` (host.ts)."""
    try:
        return str(_os.lstat(_wf_path(p)).st_dev)
    except (OSError, ValueError, _JsTypeError):
        return None


def wf_real_path(p, *_):
    """`realPath` (host.ts): realpath(3), the call Node makes, through ctypes. It spells each part
    as the disk has it, which `os.path.realpath` does not on macOS: without ctypes there, None."""
    mac = _sys.platform == "darwin"
    if mac and _libc_realpath() is None:
        return None
    try:
        real = _realpath_native(_wf_path(p))
    except (OSError, ValueError, _JsTypeError):
        return None
    if _wf_windows():
        return real.replace("\\", "/")
    data = "/System/Volumes/Data"
    if mac and real.startswith(f"{data}/"):
        short = real[len(data) :]
        found = wf_file_id(real)
        if found is not None and wf_file_id(short) == found:
            return short
    return real


def wf_mount_in(real, *_):
    """`mountIn` (host.ts)."""
    if "\0" in real:
        return None
    if _sys.platform != "linux":
        return ""
    try:
        lines = _wf_read(f"{_WF_PROC}/self/mountinfo").split("\n")
    except OSError:
        return None
    for line in lines:
        fields = line.split(" ")
        if len(fields) < 5:
            continue
        at = _re.sub(r"\\([0-7]{3})", lambda m: chr(int(m[1], 8)), fields[4])
        if at == real or at.startswith(f"{real}/"):
            return at
    return ""


def _wf_proc_names(pid):
    """What `/proc/<pid>` names: `(working directory, program, root, open files)`, mapped files."""
    base = f"{_WF_PROC}/{pid}"
    names = []
    mapped = []

    def link(name):
        try:
            names.append(_os.readlink(_os.fsencode(f"{base}/{name}")).decode("utf-8", "replace"))
        except OSError:
            pass  # ended meanwhile, or another user's

    link("cwd")
    link("exe")
    link("root")
    try:
        for fd in _os.listdir(f"{base}/fd"):
            link(f"fd/{fd}")
    except OSError:
        pass
    try:
        for line in _wf_read(f"{base}/maps").split("\n"):
            at = line.find("/")
            if at >= 0:
                mapped.append(line[at:])
    except OSError:
        pass
    return names, mapped


_WF_LSOF = {8: "\\b", 9: "\\t", 10: "\\n", 12: "\\f", 13: "\\r", 92: "\\\\"}


def _wf_as_lsof_writes(name):
    """`asLsofWrites` (host.ts)."""
    out = ""
    for b in _os_text(name).encode("utf-8", "surrogateescape"):
        if b in _WF_LSOF:
            out += _WF_LSOF[b]
        elif b < 0x20:
            out += f"^{chr(b + 0x40)}"
        else:
            out += chr(b) if b < 0x7F else f"\\x{b:02x}"
    return out


def wf_users_of(real, *_):
    """`usersOf` (host.ts)."""
    if wf_real_path(real) != real:
        return None
    if _wf_windows():
        return []

    def holds(name, at):
        return name == at or name.startswith(f"{at}/")

    found = set()
    if _sys.platform == "linux":
        try:
            _os.readlink(f"{_WF_PROC}/self/cwd")
            pids = _os.listdir(_WF_PROC)
        except OSError:
            return None
        # `maps` writes a line break as \012 and nothing else in another way
        in_maps = real.replace("\n", "\\012")
        for pid in pids:
            if not _re.fullmatch(r"[0-9]+", pid):
                continue
            names, mapped = _wf_proc_names(pid)
            if any(holds(n, real) for n in names) or any(holds(n, in_maps) for n in mapped):
                found.add(int(pid))
        return sorted(found)
    # how the lsof of another system writes the rest is not known
    if _sys.platform != "darwin" and not _re.fullmatch(r"[ -\[\]-~]*", real):
        return None
    places = ["/usr/sbin/lsof", "/usr/bin/lsof", "lsof"]
    ran = _wf_system(places, ["-n", "-P", "-w", "-F", "pn"])
    if ran is None:
        return None
    shown = _wf_as_lsof_writes(real)
    pid = 0
    saw_self = False
    for line in ran[1].split("\n"):
        if line.startswith("p"):
            pid = int(line[1:]) if line[1:].isdecimal() else 0
            saw_self = saw_self or pid == _os.getpid()
        elif line.startswith("n") and holds(line[1:], shown):
            found.add(pid)
    # a list without this process is not a list of the processes
    return sorted(found) if saw_self else None


def wf_look_into(p, *_):
    """`lookInto` (host.ts)."""
    seen = {
        "bytes": 0,
        "state": "",
        "memories": [],
        "worktrees": [],
        "repos": [],
        "mount": "",
    }
    try:
        top = _os.lstat(_wf_path(p))
        if not _wf_is_folder(top):
            seen["bytes"] = top.st_size
            return seen
        folders = [(p, False)]
        while folders:
            at, in_git = folders.pop()
            names = sorted(readdir_sync(at), key=_js_code_units)
            if not in_git and {"HEAD", "objects", "refs"}.issubset(names):
                seen["repos"].append(at)
            for name in names:
                full = f"{at}/{name}"
                st = _os.lstat(_wf_path(full))
                folder = _wf_is_folder(st)
                low = name.lower()
                if not in_git and seen["state"] == "" and low in _WF_STATE:
                    seen["state"] = full
                if not in_git and low == ".bantamkit":
                    seen["memories"].append(full)
                if not in_git and low == ".git":
                    seen["repos" if folder else "worktrees"].append(at)
                if not folder:
                    seen["bytes"] += st.st_size
                elif st.st_dev != top.st_dev:
                    if seen["mount"] == "":
                        seen["mount"] = full
                else:
                    folders.append((full, in_git or low == ".git"))
        return seen
    except (OSError, ValueError, _JsTypeError):
        return None


def _wf_without_state(folder, out):
    """`withoutState`: the records of `git status` but for the untracked ones of `.workflow/`."""
    records = [r for r in out.split("\0") if r != ""]
    if not any(r.startswith("?? ") and ".workflow/" in r for r in records):
        return records
    prefix = _wf_git(folder, ["rev-parse", "--show-prefix"])
    if prefix is None or prefix[0] != 0:
        return None
    state = f"?? {_wf_line(prefix[1])}.workflow/"
    return [r for r in records if not r.startswith(state)]


_WF_HASH_MAX_BYTES = 64_000_000


def _wf_hashable(p):
    """`hashable` (host.ts): a file that git may read, no link, pipe or device in its place."""
    try:
        st = _os.lstat(_wf_path(p))
    except (OSError, ValueError, _JsTypeError):
        return False
    return _stat.S_ISREG(st.st_mode) and st.st_size <= _WF_HASH_MAX_BYTES


def _wf_rewritten(top, rows):
    """`rewritten` (host.ts): the files whose content is not that of the index."""
    out = []
    files = []
    for row in rows:
        name = row.partition("\t")[2]
        if _wf_hashable(f"{top}/{name}"):
            files.append((name, row.split(" ", 2)[1]))
        else:
            out.append(name)
    for at in range(0, len(files), 500):
        part = files[at : at + 500]
        ran = _wf_git(top, ["hash-object", "--", *(name for name, _ in part)])
        if ran is None:
            return None
        now = ran[1].split("\n")
        for i, (name, known) in enumerate(part):
            if ran[0] != 0 or i >= len(now) or known != now[i]:
                out.append(name)
    return out


def _wf_changed_unseen(folder, options, spec, untracked):
    """`changedUnseen` (host.ts): changed files that git was told not to look at, then submodules."""
    asked = ["ls-files", "-v", "-s", "-z", "--full-name", "--", spec]
    files = _wf_git(folder, [*options, *asked])
    if files is None or files[0] != 0:
        return None
    rows = files[1].split("\0")
    links = [r for r in rows if r.startswith("160000 ", 2)]
    unseen = [r for r in rows if _re.match(r"[a-zS] (?!160000)", r)]
    if not links and not unseen:
        return []
    place = wf_git_place(folder)
    if place is None or place["top"] == "":
        return None
    there = [
        r[2:]
        for r in unseen
        if r[0] not in "sS"
        or wf_path_kind(f"{place['top']}/{r.partition(chr(9))[2]}") != "missing"
    ]
    changed = _wf_rewritten(place["top"], there)
    if changed is None:
        return None
    for name in dict.fromkeys(r.partition("\t")[2] for r in links):
        below = f"{place['top']}/{name}"
        if wf_path_kind(f"{below}/.git") == "missing":
            continue
        if wf_real_path(below) != below:
            changed.append(name)
            continue
        asked = ["--porcelain", "-z", untracked, "--ignore-submodules=dirty"]
        s = _wf_git(below, ["status", *asked])
        deeper = _wf_changed_unseen(below, [], ":/", untracked)
        if s is None or s[0] != 0 or deeper is None:
            return None
        if s[1] != "" or deeper:
            changed.append(name)
    return changed


def wf_tree_of(folder, *_):
    """`treeOf` (host.ts)."""
    head = _wf_git(folder, ["rev-parse", "--verify", "--quiet", "HEAD^{tree}"])
    if head is None or head[0] != 0:
        return None
    untracked = "--untracked-files=normal"
    asked = ["--porcelain", "-z", untracked, "--ignore-submodules=dirty"]
    s = _wf_git(folder, ["status", *asked])
    if s is None or s[0] != 0:
        return None
    changes = _wf_without_state(folder, s[1])
    below = _wf_changed_unseen(folder, [], ":/", untracked)
    if changes is None or below is None:
        return None
    return {"tree": head[1].strip(), "clean": not changes and not below}


def wf_changed_files(p, untracked, *_):
    """`changedFiles` (host.ts)."""
    whole = wf_path_kind(p) == "folder"
    folder = p if whole else _posix_dirname(p)
    spec = "." if whole else _posix_basename(p)
    mode = f"--untracked-files={'normal' if untracked else 'no'}"
    options = ["--literal-pathspecs"]
    asked = ["--porcelain", "-z", "--no-renames", mode, "--ignore-submodules=dirty", "--", spec]
    ran = _wf_git(folder, [*options, "status", *asked])
    if ran is None:
        return None
    if _wf_no_files(folder, ran):
        return []
    if ran[0] != 0:
        return None
    found = [r[3:] for r in ran[1].split("\0") if r != ""]
    below = _wf_changed_unseen(folder, options, spec, mode)
    return None if below is None else [*found, *(n for n in below if n not in found)]


def wf_tracked_in(p, *_):
    """`trackedIn` (host.ts)."""
    folder = _posix_dirname(p)
    name = f":(icase,literal){_posix_basename(p)}"
    ran = _wf_git(folder, ["ls-files", "-z", "--full-name", "--", name])
    if ran is None:
        return None
    if _wf_no_files(folder, ran):
        return ""
    return ran[1].split("\0")[0] if ran[0] == 0 else None


def wf_ignored_in(worktree, p, *_):
    """`ignoredIn` (host.ts)."""
    asked = ["--others", "--ignored", "--exclude-standard", "--", p]
    ran = _wf_git(worktree, ["--literal-pathspecs", "ls-files", "-z", *asked])
    return None if ran is None or ran[0] != 0 else ran[1].split("\0")[0]


def wf_has_own_commits(repo, *_):
    """`hasOwnCommits` (host.ts)."""
    bare = all(wf_path_kind(f"{repo}/{n}") != "missing" for n in ("HEAD", "objects", "refs"))
    named = ["--git-dir=."] if bare else []
    asked = [*named, "rev-list", "--max-count=1", "--all", "--not", "--remotes"]
    ran = _wf_git(repo, asked)
    return None if ran is None or ran[0] != 0 else ran[1].strip() != ""


def wf_git_place(folder, *_):
    """`gitPlace` (host.ts)."""
    top = _wf_git(folder, ["rev-parse", "--show-toplevel"])
    if top is None:
        return None
    if _wf_no_repository(folder, top):
        return {"top": "", "common": ""}
    common = _wf_git(folder, ["rev-parse", "--git-common-dir"])
    if top[0] != 0 or common is None or common[0] != 0:
        return None
    real_top = wf_real_path(_wf_line(top[1]))
    real_common = wf_real_path(path_resolve(folder, _wf_line(common[1])))
    if real_top is None or real_common is None:
        return None
    return {"top": real_top, "common": real_common}


def wf_is_merged(repo, worktree, into, *_):
    """`isMerged` (host.ts): in the history of `into`, or, on a branch, a merge that would change
    nothing (a squash or rebase merge)."""
    head = _wf_git(worktree, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])
    if head is None or head[0] != 0:
        return None
    if into != "HEAD":
        named = _wf_git(repo, ["show-ref", "--verify", "--quiet", into])
        if named is None or named[0] != 0:
            return None
        own = _wf_git(worktree, ["symbolic-ref", "--quiet", "HEAD"])
        if own is None or own[0] > 1:
            return None
        if own[1].strip() == into:
            return False
    commit = head[1].strip()
    ran = _wf_git(repo, ["merge-base", "--is-ancestor", commit, into])
    if ran is None or ran[0] > 1:
        return None
    if ran[0] == 0:
        return True
    branch = _wf_git(worktree, ["symbolic-ref", "--quiet", "HEAD"])
    if branch is None or branch[0] > 1:
        return None
    if branch[0] == 1:
        return False
    tree = _wf_git(repo, ["rev-parse", "--verify", "--quiet", f"{into}^{{tree}}"])
    if tree is None or tree[0] != 0:
        return None
    merged = _wf_plain_merge(repo, into, commit)
    return None if merged is None else merged != "" and merged == tree[1].strip()


def _wf_plain_merge(repo, into, commit):
    """`plainMerge` (host.ts): the tree of the merge without any merge driver, "" for a conflict."""
    own = _wf_git(repo, ["rev-parse", "--git-path", "info/attributes"])
    empty = _wf_git(repo, ["hash-object", "-t", "tree", "--stdin"])
    if own is None or own[0] != 0 or empty is None or empty[0] != 0:
        return None
    try:
        if "merge" in _wf_read_regular(_wf_path(path_resolve(repo, _wf_line(own[1])))):
            return ""
    except (OSError, ValueError, _JsTypeError) as error:
        if not _wf_gone(error):
            return None
    merged = _wf_git(
        repo,
        [
            f"--attr-source={empty[1].strip()}",
            "-c",
            "core.attributesFile=",
            "-c",
            "merge.default=bantamkit-none",
            "merge-tree",
            "--write-tree",
            "--no-messages",
            into,
            commit,
        ],
        {"GIT_ATTR_NOSYSTEM": "1"},
    )
    if merged is None:
        return None
    return merged[1].strip() if merged[0] == 0 else ""


def wf_remove_worktree(repo, worktree, *_):
    """`removeWorktree` (host.ts): never `--force`."""
    from . import gitsafe

    program = gitsafe.git_program()
    start, at = gitsafe.git_start(worktree), gitsafe.git_start(repo)
    if program is None:
        return "git did not run, or took too long"
    if start is None or at is None:
        return "git cannot tell what the configuration of the worktree starts"
    ends = at["env"].get("GIT_CEILING_DIRECTORIES", "")
    env = {**start["env"], "GIT_CEILING_DIRECTORIES": ends}
    asked = [program, *start["args"], "-C", repo, "worktree", "remove", "--", worktree]
    ran = _wf_run(asked, env, _WF_REMOVE_MS)
    if ran is None:
        return "git did not run, or took too long"
    if ran[0] == 0:
        return ""
    return _js_m_trim(ran[2]).split("\n")[0] or f"git ended with {ran[0]}"


def wf_new_name(*_):
    """`newName` (host.ts)."""
    return _secrets.token_hex(8)


def wf_make_folder(p, *_):
    """`makeFolder` (host.ts)."""
    try:
        _os.makedirs(_wf_path(p), exist_ok=True)
        return True
    except (OSError, ValueError, _JsTypeError):
        return False


def wf_remove_empty(p, *_):
    """`removeEmpty` (host.ts)."""
    try:
        _os.rmdir(_wf_path(p))
        return True
    except (OSError, ValueError, _JsTypeError):
        return False


def wf_rename(old, new, *_):
    """`rename` (host.ts): rename(2); on Windows `os.replace` is MoveFileEx's, as libuv's is."""
    try:
        _os.replace(_wf_path(old), _wf_path(new))
        return "moved"
    except (OSError, ValueError, _JsTypeError) as error:
        busy = getattr(error, "errno", None) == _errno.EBUSY
        return "busy" if busy or getattr(error, "winerror", None) in _WF_WIN_BUSY else None


def _wf_rm(p):
    """`fs.rmSync(p, {recursive: true, force: true, maxRetries: 2})`: did it work? Node tries again
    after 100 and 200 ms, only for the errors of `_WF_RM_RETRY`."""
    for wait in (0.1, 0.2, 0):
        error = _remove_all(p)
        if error is None or error.errno == _errno.ENOENT:
            return True
        if error.errno not in _WF_RM_RETRY:
            return False
        _time.sleep(wait)
    return False


def _wf_unlock_folders(p):
    """`unlockFolders`, with a list in place of the recursion; follows no link."""
    folders = [p]
    while folders:
        at = folders.pop()
        if not _wf_is_folder(_os.lstat(at)):
            continue
        _os.chmod(at, 0o700)
        with _os.scandir(at) as entries:
            folders.extend(e.path for e in entries if e.is_dir(follow_symlinks=False))


def wf_remove_tree(p, *_):
    """`removeTree` (host.ts). A tree deeper than Python's recursion limit (`_remove_all`) stays."""
    try:
        path = _wf_path(p)
        if _wf_rm(path):
            return True
        # a module cache is often read only
        _wf_unlock_folders(path)
        return _wf_rm(path)
    except (OSError, ValueError, _JsTypeError, RecursionError):
        return False


# J103-H1 (owner ruling R1): the drafter walks (`skilldraftcore.ts`) are compiled. A drafter written
# in Python or a generated one handed
# in from Python reaches them through `_DrafterLink`, the object the walks read as a `Drafter`.


class _DrafterLink(_JsObject):
    """A Python drafter as the compiled walks read a `Drafter` (J103-H1): `label` is read from it
    when the walk reads it (a class attribute, an instance attribute or a property alike), `ask`
    is called on it, and an `Exception` its `ask` raises is raised as a JS `Error`, which the
    walk's bare `catch` takes as Node's takes any throw (Python's walk caught every `Exception`
    before; a `BaseException` such as `KeyboardInterrupt` still escapes)."""

    _js_name = "Object"
    _js_own = frozenset({"ask", "label"})
    _js_own_methods = frozenset({"ask"})

    def __init__(self, drafter):
        object.__setattr__(self, "_drafter", drafter)

    @property
    def label(self):
        return self._drafter.label

    def ask(self, system, user, *_):
        try:
            return self._drafter.ask(system, user)
        except _JsError:
            raise
        except Exception as error:
            raise _JsError(str(error)) from error


def error_name(e=None, *_):
    """`errorName(e)` (skillmineseams.ts): `OSError` for any filesystem error, else the class
    name, the word the hand-written `skillmine.error_name` answered. The generated `parseNow`'s
    refusal is `ValueError`, as the hand-written `retention.parse_now` raises it."""
    if type(e) is _JsError and str(e).startswith("not a retention timestamp: "):
        return "ValueError"
    return "OSError" if isinstance(e, OSError) else type(e).__name__


def elapsed_clock(clock=None, *_):
    """`elapsedClock(clock)` (skillmineseams.ts): whole milliseconds since this call, read off
    `clock` (nanoseconds; `time.monotonic_ns` when `undefined`)."""
    read = clock if callable(clock) else _time.monotonic_ns
    t0 = read()
    return lambda *_: (read() - t0) // 1_000_000


def catchable_drafter(drafter, *_):
    """`catchable(drafter)` (skilldraftseams.ts): the drafter as a `_DrafterLink`."""
    return _DrafterLink(drafter)


# J105-PT59: the seam of evaltasks.ts and evaldocs.ts (evalseams.ts).
def ev_task_files(directory, *_):
    return [str(f) for f in sorted(_pathlib.Path(directory).glob("*.yaml"))]


def ev_is_dict(v, *_):
    return isinstance(v, dict)


def ev_is_int(v, *_):
    return isinstance(v, int) and not isinstance(v, bool)


def ev_type(v, *_):
    return type(v).__name__


def ev_int_bounds(column, *_):
    try:
        return [int(column["low"]), int(column["high"])]
    except (KeyError, TypeError, ValueError):
        return None


def ev_draw(key, count, *_):
    return int.from_bytes(_hashlib.sha256(key.encode()).digest()[:8], "big") % count


def ev_cell_parts(cell, *_):
    return ["".join(c for c in cell if c.isalpha()), "".join(c for c in cell if c.isdigit())]


def ev_column_number(letters, *_):
    column = 0
    for char in letters:
        column = column * 26 + (ord(char.upper()) - 64)
    return column


def ev_contains_term(output, term, *_):
    pattern = rf"(?<!\d,)(?<!\w){_re.escape(term)}(?!\w)(?!,\d)"
    return _re.search(pattern, output, _re.IGNORECASE) is not None


def ev_json_equals(output, expected, *_):
    from ..contract import extract_json

    try:
        return extract_json(output) == expected
    except ValueError:
        return False


def ev_tool_names(messages, *_):
    return [tc.name for m in messages for tc in m.tool_calls]


# J105-PT60: the answer checks' two (evalanswers.ts).
def ev_repr(v, *_):
    return _ucd15_repr(repr(v))


def ev_row_digits(prompt, prefix, width, *_):
    pattern = rf"(?<!\d){_re.escape(prefix)}\d{{{width}}}(?!\d)"
    return [token[len(prefix) :] for token in _re.findall(pattern, prompt)]


# J105-PT63: the seam of criticpoints.ts and criticvariants.ts (criticseams.ts).
def cv_count(text, part, *_):
    return text.count(part)


def cv_substitute(text, old, replacement, *_):
    return text.replace(old, replacement)


def cv_in(value, holder, *_):
    return value in holder


def cv_refusal(read, *_):
    try:
        read()
    except (KeyError, TypeError, ValueError) as error:
        return str(error)
    return None


def cv_windows_shape(path, *_):
    windows = _pathlib.PureWindowsPath(path)
    return [windows.root, ".." in windows.parts]


def cv_git_show(spec, *_):
    import subprocess

    from . import gitsafe

    if gitsafe.git_program() is None:
        start = {"args": [], "env": gitsafe.program_env()}
    else:
        start = gitsafe.git_start(_os.getcwd())
    if start is None:
        return [None, "git could not read this folder's configuration"]
    asked = ["show", "--end-of-options", spec]
    try:
        done = subprocess.run(
            ["git", *start["args"], *asked],
            env=start["env"],
            check=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        if done.returncode:  # the message leaves the arguments of `gitStart` out
            raise subprocess.CalledProcessError(done.returncode, ["git", *asked])
    except (OSError, subprocess.CalledProcessError) as error:
        return [None, str(error)]
    return [done.stdout, None]


def py_round_float(x, ndigits):
    """`pyRoundFloat` (runtime-ts/src/pysem.ts): CPython's `round(float(x), ndigits)`."""
    return round(float(_js_num(x)), int(_js_num(ndigits)))


# J105-PT30: the model client's (clienthttp.ts): one request, and `json.loads` of what came.
def cl_open_http(timeout_ms, *_):
    from .. import client

    return client._open_http(timeout_ms / 1000)


def cl_wire_forms(items, *_):
    return [item.to_wire() for item in items]


def cl_tool_call_fields(call, *_):
    return [call.id, call.name, call.arguments]


def cl_hide_field(held, name, *_):
    return None


def cl_usage_fields(usage, *_):
    return [
        usage.prompt_tokens,
        usage.completion_tokens,
        usage.finish_reason,
        usage.prompt_tokens_verdict,
    ]


def cl_wire_loads(content, *_):
    return {"value": _json.loads(content), "error": None}


def cl_wire_repr(document, *_):
    return _ucd15_repr(repr(document["value"]))


def cl_wire_int(document, outer, key, *_):
    held = document["value"].get(outer)
    value = held.get(key) if isinstance(held, dict) else None
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def cl_wire_arguments(raw, *_):
    try:
        return {"value": _stdlib312().json_loads(raw), "error": None}
    except ValueError as error:
        return {"value": None, "error": error}


def pdf_utf16_text(hex_, *_):
    """`utf16Text` (runtime-ts/src/pdffontseams.ts): hex digits as UTF-16BE, as pdfread.py reads them."""
    return bytes.fromhex(hex_ + "0" if len(hex_) % 2 else hex_).decode("utf-16-be", "replace")


# J105-PT52: the token budget's (budgetseams.ts): CPython's operators, and the client wrapper.
def bu_at_least(left, right, *_):
    return bool(left >= right)


def bu_below(left, right, *_):
    return bool(left < right)


def bu_times(left, right, *_):
    return left * right


def bu_get_attr(value, name, *_):
    return getattr(value, name)


def bu_set_attr(value, name, given, *_):
    setattr(value, name, given)


def bu_budgeted_client(inner, budget, *_):
    from ..budget import _BudgetedClient

    return _BudgetedClient(inner, budget)


def bu_unwrapped_client(client, *_):
    from ..budget import _BudgetedClient

    return client.inner if isinstance(client, _BudgetedClient) else client


# J105-PT53: what the agent loop asks of a caller's own objects (agentseams.ts).
def ag_attr(v, name, *_):
    return getattr(v, name)


def ag_attr_or(v, name, fallback, *_):
    return getattr(v, name, fallback)


def ag_is_sequence(v, *_):
    return isinstance(v, (list, tuple))


def ag_dict_copy(v, *_):
    copy = dict(v)
    v.items()
    return copy


def ag_int_of_text(text, *_):
    try:
        return int(text)
    except ValueError:
        return _JS_UNDEFINED


def ag_float_of_text(text, *_):
    try:
        return float(text)
    except ValueError:
        return _JS_UNDEFINED


def ag_supports_response_format(client, *_):
    return hasattr(client, "_response_format_unsupported") and not (
        client._response_format_unsupported
    )


def ag_call_client(client, messages, tools, response_format, async_refusal, *_):
    if response_format is None:
        answer = client.chat(messages, tools=tools)
    else:
        answer = client.chat(messages, tools=tools, response_format=response_format)
    if not hasattr(type(answer), "__await__"):
        return answer
    from .errors import BantamError

    if hasattr(answer, "close"):
        answer.close()  # or Python warns that it was never awaited
    raise BantamError(async_refusal)


def _allowed(budget, priority, async_refusal):
    answer = budget.allow(priority)
    if answer is True or answer is False or not hasattr(type(answer), "__await__"):
        return bool(answer)
    from .errors import BantamError

    if hasattr(answer, "close"):
        answer.close()  # or Python warns that it was never awaited
    raise BantamError(async_refusal)


def ag_budget_allows(budget, async_refusal, *_):
    return _allowed(budget, "required", async_refusal)


def ag_offered_tools(tools, *_):
    return [held.tool for held in tools]


def ag_find_tool(tools, name, *_):
    for held in tools:
        if held.tool.name == name:
            return held
    return None


def ag_tool_names(tools, *_):
    return [held.tool.name for held in tools]


def ag_system_text(v, *_):
    return format(v, "")


def ag_handler_accepts(handler, arguments, *_):
    from ..agent import handler_accepts

    return handler_accepts(handler, arguments)


def ag_call_handler(handler, arguments, *_):
    return handler(**arguments)


def ag_call_hook(hook, task, output, messages, *_):
    if getattr(hook, "wants_transcript", False):
        return hook(task, output, messages)
    return hook(task, output)


def ag_attempt_call(agent, tooldef, call, *_):
    try:
        return {"failed": False, "value": agent._answer(tooldef, call), "error": None}
    except Exception as error:  # noqa: BLE001 - a tool's failure is the loop's observation
        return {"failed": True, "value": "", "error": error}


def ag_with_scopes(agent, batch, *_):
    from contextlib import ExitStack

    with ExitStack() as stack:
        for scope in agent._batch_scopes:
            stack.enter_context(scope())
        agent._dispatch_all(batch)


# J105-PT54: the seam of loopguard.ts and structured.ts (gateseams.ts).
def gt_above(a, b, *_):
    return bool(a > b)


def gt_sha256_hex(text, *_):
    from hashlib import sha256

    return sha256(text.encode()).hexdigest()


def gt_new_streaks(*_):
    return {}


def gt_prior_streak(streaks, tool, *_):
    return list(streaks.get(tool, ("", 0)))


def gt_hold_streak(streaks, tool, digest, count, *_):
    streaks[tool] = (digest, count)


def gt_drop_streak(streaks, tool, *_):
    streaks.pop(tool, None)


def gt_wrap_tools(agent, guard, *_):
    agent.tools[:] = [guard._wrap(guard._unwrap(held)) for held in agent.tools]


def gt_add_gate_hook(agent, gate, *_):
    agent.add_post_hook(gate)


def gt_ask_client(client, messages, response_format, *_):
    if response_format is None:
        return client.chat(messages)
    return client.chat(messages, response_format=response_format)


def gt_holds_json(text, *_):
    from ..contract import extract_json

    try:
        extract_json(text)
    except ValueError:
        return False
    return True


def gt_check_answer(content, schema, *_):
    import jsonschema
    import referencing

    from ..contract import extract_json

    data = unparsed = path = None
    message = ""
    try:
        data = extract_json(content)
        jsonschema.validate(data, schema, registry=referencing.Registry())
    except ValueError as error:
        data, unparsed = None, error
    except jsonschema.ValidationError as error:
        data, path, message = None, list(error.absolute_path), error.message
    return {"data": data, "unparsed": unparsed, "path": path, "message": message}


# ---------------------------------------- J105-PT55: filegraphseams.ts, the file access graph


def fg_new_reads(*_):
    return {}


def fg_reads_get(reads, path, *_):
    return reads.get(path)


def fg_reads_set(reads, key, record, *_):
    reads[key] = record


def fg_reads_values(reads, *_):
    return list(reads.values())


def fg_copy_readers(readers, *_):
    return dict(readers or {})


def fg_reader_arg(readers, tool, *_):
    return readers.get(tool)


def fg_argument_of(arguments, name, *_):
    return arguments.get(name)


def fg_norm_path(raw, *_):
    import posixpath

    return posixpath.normpath(str(raw))


def fg_utf8_length(text, *_):
    return len(text.encode())


def fg_sha256_hex(text, *_):
    import hashlib

    return hashlib.sha256(text.encode()).hexdigest()


def fg_tool_def(tool, handler, *_):
    from ..agent import ToolDef

    return ToolDef(tool=tool, handler=handler)


def fg_wrap_tools(agent, graph, *_):
    agent.tools[:] = [graph._wrap(held) for held in agent.tools]


def fg_wrap_registration(agent, graph, *_):
    original = agent.register_tool

    def register_and_wrap(tooldef):
        original(graph._wrap(tooldef))

    agent.register_tool = register_and_wrap


def fg_register_on(agent, tooldef, *_):
    agent.register_tool(tooldef)


def fg_add_system_on(agent, text, *_):
    agent.add_system(text)


def fg_reader_handler(graph, tool, path_arg, inner, *_):
    def handler(**kwargs):
        return graph._observe(tool, path_arg, inner, kwargs)

    return handler


def fg_render_handler(graph, *_):
    return graph.render


def fg_write_text(path, text, *_):
    import pathlib

    pathlib.Path(path).write_text(text, encoding="utf-8", newline="\n")


def fg_load_document(path, *_):
    import pathlib

    return _stdlib312().json_loads(pathlib.Path(path).read_text(encoding="utf-8"))


def fg_loaded_read(entry, make, *_):
    from ..filegraph import FileRead

    record = FileRead(**entry)
    return [entry["path"], record]


# J105-PT56: the seam of critique.ts (critiqueseams.ts).
def cq_format_prompt(prompt, fields, *_):
    return prompt.format(**fields)


def cq_evidence_for(messages, budget, *_):
    from ..contract import render_evidence

    return render_evidence(messages, budget)


def cq_optional_allowed(budget, async_refusal, *_):
    return _allowed(budget, "optional", async_refusal)


def cq_judge_fields(gate, fields, *_):
    return gate._judge(**fields)


def cq_add_critique_hook(agent, gate, *_):
    agent.add_post_hook(gate)


# J105-PT61: the seam of evalloop.ts and evaltools.ts (evalloopseams.ts).
def _el():
    """`bantamkit.evalrun`: what a run is built from is looked up there at each call."""
    from .. import evalrun

    return evalrun


def el_has_attr(v, name, *_):
    return hasattr(v, name)


def el_int_or(value, *_):
    try:
        return int(value)
    except (TypeError, ValueError):
        return value


def el_sorted(v, *_):
    return sorted(v)


def el_comparison_refusal(start, rows, *_):
    try:
        _ = start < 0 or rows < 1
    except TypeError as error:
        return str(error)
    return None


def el_error_line(error, *_):
    return f"{type(error).__name__}: {error}"


def _el_lookup(answer):
    def handler(item):
        return answer({"item": item})

    return handler, "_lookup.<locals>.handler"


def _el_read_file(answer):
    def read_file(path):
        return answer({"path": path})

    return read_file, "_workspace_tools.<locals>.read_file"


def _el_list_files(answer):
    def list_files():
        return answer({})

    return list_files, "_workspace_tools.<locals>.list_files"


def _el_list_documents(answer):
    def list_documents():
        return answer({})

    return list_documents, "_document_tools.<locals>.list_documents"


def _el_read_document(answer):
    def read_document(document=None, part=None, offset=0, limit=None):
        return answer({"document": document, "part": part, "offset": offset, "limit": limit})

    return read_document, "_document_tools.<locals>.read_document"


_EL_HANDLERS = {
    "lookup": _el_lookup,
    "read_file": _el_read_file,
    "list_files": _el_list_files,
    "list_documents": _el_list_documents,
    "read_document": _el_read_document,
}


def el_tool_handler(kind, answer, *_):
    # Real signatures and the names `evalrun` gave them: behind a loop guard or a file graph CPython's
    # own sentence for a wrong call, which quotes both, is what the model reads.
    handler, handler.__qualname__ = _EL_HANDLERS[kind](answer)
    return handler


def el_asked_with(tools, response_format, *_):
    return [tools, response_format]


def el_ask_inner(inner, messages, tools, response_format, *_):
    if response_format is None:
        return inner.chat(messages, tools)
    return inner.chat(messages, tools, response_format=response_format)


def el_add_judge(agent, gate, *_):
    agent.add_post_hook(gate if callable(gate) else gate.judge)


def el_new_agent(client, tools, max_turns, observation_budget, *_):
    return _el().Agent(
        client=client, tools=tools, max_turns=max_turns, observation_budget=observation_budget
    )


def el_new_budget(ceiling, optional_cutoff, *_):
    return _el().TokenBudget(ceiling=ceiling, optional_cutoff=optional_cutoff)


def el_new_json_gate(max_attempts, *_):
    return _el().JsonAnswerGate(max_attempts=max_attempts)


def el_new_critic(rubric, max_rounds, *_):
    return _el().CritiqueGate(rubric, max_rounds=max_rounds, deterministic_sampling=True)


def el_new_grounded_critic(max_rounds, evidence_budget, *_):
    return _el().GroundedCritiqueGate(
        max_rounds=max_rounds, evidence_budget=evidence_budget, deterministic_sampling=True
    )


def el_new_graph(readers, flags, *_):
    return _el().FileAccessGraph(readers=readers, **flags)


def el_new_guard(inject_at, warn_at, *_):
    return _el().LoopGuard(inject_at=inject_at, warn_at=warn_at)


def el_seeded_memory(directory, facts, *_):
    evalrun, root = _el(), _pathlib.Path(directory)
    store = evalrun.MemoryStore(root)
    for fact in facts:
        store.save(fact["type"], fact["name"], fact["description"], fact["body"])
    return evalrun.Memory(store=root)


def el_attach(agent, component, *_):
    agent.use(component)


def el_write_json(path, payload, *_):
    try:
        text = _json.dumps(payload, indent=2)
        _pathlib.Path(path).write_text(text, encoding="utf-8", newline="\n")
    except (OSError, TypeError, ValueError) as error:
        return str(error)
    return None


def el_tell_result(on_result, result, *_):
    on_result(result)


def el_run_one(runner, client, task, config, workdir, options, *_):
    return runner(
        client,
        task,
        config,
        _pathlib.Path(workdir),
        transcripts_dir=options["transcriptsDir"],
        repeat=options["repeat"],
        profile=options["profile"],
    )


def el_print_error(line, *_):
    print(line, file=_sys.stderr)


def el_make_temp_folder(prefix, *_):
    import tempfile

    return tempfile.mkdtemp(prefix=prefix)


# J105-PT64: the seam of criticverdict.ts and criticrun.ts (criticseams.ts).
def cv_transcript_files(directory, *_):
    return [str(f) for f in sorted(_pathlib.Path(directory).glob("*.json"))]


def cv_read_transcript(path, *_):
    try:
        text = _pathlib.Path(path).read_text(encoding="utf-8")
        return [_stdlib312().json_loads(text), None]
    except ValueError as error:
        return [None, str(error)]


def cv_recorded_int(value, *_):
    return int(value)


def cv_payload_text(payload, sort_keys, *_):
    # `json.dumps` of the value as it is, not through `from_js`: a whole float stays `1.0` there.
    return _json.dumps(payload, ensure_ascii=False, sort_keys=sort_keys)


def cv_sorted_ids(ids, *_):
    return sorted(ids)


def cv_tell_row(on_row, row, *_):
    on_row(row)

# ts2py adapters: hand-written Python for the imports and Node globals ts2py does not compile.
# Every name here is declared in tools/ts2py-bantamkit/ts2py.toml with the reason it is faithful,
# and RULES.md (Adapters) records how each was measured. Nothing else may be imported this way.
import codecs as _codecs
import datetime as _datetime
import errno as _errno
import fnmatch as _fnmatch
import functools as _functools
import gzip as _gzip
import hashlib as _hashlib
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
import typing as _typing
import unicodedata as _unicodedata
import zlib as _zlib

from __RUNTIME__ import (
    _JS_UNDEFINED,
    _js_code_units,
    _js_lifted,
    _js_m_toLowerCase,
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
# crate's tests, `--suite ts2py-codec`) loads the file from wherever `bantamkit` is on the path,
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

# J90-P7 (#316 G4): mypyc reads this module (it is never compiled) to know the base of a compiled
# `class E extends BantamError`. A base it cannot see is `Any`, and mypyc then builds the class on
# `object` alone, silently; this declaration, which only a type checker reads, names the class
# `__getattr__` builds.
if _typing.TYPE_CHECKING:

    class BantamError(_JsError):
        pass


# `BantamError` (and J89-4a's `PyScalar`, `VALID_OUTCOMES`; J90-2 retired the lock's and the hot
# index's constants, now compiled)
# are provided lazily by `__getattr__` below and are not listed, so a star import does not build
# them (and import `bantamkit.client` / `storage.lock` / the codec / the hot index).
__all__ = [
    "DocBadZipFile",
    "DocXmlElement",
    "DocXmlEncodingError",
    "DocXmlParseError",
    "DocZipMemberUnreadable",
    "DocZipMethodUnsupported",
    "DocZipNameNotUtf8",
    "DocZipReader",
    "doc_a2b_uu",
    "doc_bytes_repr",
    "doc_crc32",
    "doc_decode_body",
    "doc_decode_charset",
    "doc_decode_quoted_printable",
    "doc_decode_utf8",
    "doc_decode_uu",
    "doc_error_message",
    "doc_file_size",
    "doc_html_head",
    "doc_html_rows",
    "doc_is_damaged_member",
    "doc_is_mime_header_unparsable",
    "doc_is_os_error",
    "doc_is_unreadable_optional",
    "doc_mime_leaves",
    "doc_norm_join",
    "doc_paragraph_rows",
    "doc_parse_xml",
    "doc_posix_dirname",
    "doc_py_codec_module",
    "doc_py_int",
    "doc_py_normalize_encoding",
    "doc_py_split",
    "doc_py_splitlines",
    "doc_read_prefix",
    "doc_read_python_only",
    "doc_rels_member_of",
    "doc_shared_string_texts",
    "doc_sheet_tally",
    "doc_stat_path",
    "doc_text_rows",
    "doc_unescape",
    "doc_utf8_cut",
    "doc_utf8_length",
    "doc_utf8_prefix",
    "doc_utf8_scan",
    "UC_RECORD_KEY",
    "uc_fill",
    "uc_parse_record_text",
    "uc_read_record_text",
    "uc_trim_text",
    "uc_update_command",
    "vc_compare_keys",
    "vc_version_key",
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
    "ensure_bantamkit_gitignore",
    "exists_sync",
    "extra_of",
    "format_fact",
    "fstat_sync",
    "gunzip_sync",
    "gzip_sync",
    "hash_hex",
    "hash_hex_int",
    "homedir",
    "lifecycle_of",
    "link_sync",
    "lstat_sync",
    "matches_md",
    "node_realpath",
    "mkdir_sync",
    "open_sync",
    "os_error_class_name",
    "parse_frontmatter",
    "parse_json",
    "path_basename",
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
    "py_list",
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
    "py_pow",
    "py_read_text",
    "py_realpath",
    "py_replace",
    "py_repr",
    "py_round_float9",
    "py_scandir_names",
    "py_scandir_probe",
    "py_search_word",
    "py_split",
    "split_fact_text",
    "py_strip",
    "py_suffix",
    "py_truthy",
    "py_unlink",
    "py_wordchar",
    "py_write_text",
    "py_write_text_atomic",
    "random_bytes",
    "read_file_bytes",
    "read_file_sync",
    "read_sync",
    "readdir_sync",
    "resolve_implicit_tag",
    "rename_sync",
    "rm_sync",
    "rmdir_sync",
    "retentionFs",
    "skillreportDeps",
    "spawn_retention_child",
    "hook_message",
    "process_cwd",
    "unlink_sync",
    "path_relative",
    "PATH_SEP",
    "sorted_path_names",
    "stat_sync",
    "today_local",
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
    "py_relative_scan",
    "py_slot_groups",
    "py_sub_spaces",
    "py_unresolved_terms",
    "packaged_assets_dir",
    "path_resolve",
    "repo_assets_dir",
    "py_home",
    "py_lower",
    "py_has_alnum",
    "py_is_alpha",
    "py_starts_with_space",
    "py_starts_with_alpha",
    "py_ends_with_alpha",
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
            raise TypeError("ts2py: a TextDecoder for anything but UTF-8 is outside the subset")
        fatal = ignore_bom = False
        if options is not _JS_UNDEFINED and options is not None:
            if not isinstance(options, dict) or set(options) - {"fatal", "ignoreBOM"}:
                raise TypeError(
                    "ts2py: TextDecoder options other than fatal/ignoreBOM are outside the subset"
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
    """`new Date()` with no argument: the local calendar fields of the current instant."""

    _js_name = "Date"
    _js_own = frozenset({"getFullYear", "getMonth", "getDate"})
    _js_own_methods = frozenset({"getFullYear", "getMonth", "getDate"})

    def __init__(self, *args):
        if args:
            raise TypeError("ts2py: new Date(...) with an argument is outside the subset")
        object.__setattr__(self, "_js_now", _datetime.datetime.now())

    def getFullYear(self):
        return self._js_now.year

    def getMonth(self):
        return self._js_now.month - 1

    def getDate(self):
        return self._js_now.day


# ---------------------------------------------------------------- J87-3 (#316 G1): pricing


def py_repr(s):
    """`pyRepr` (runtime-ts/src/pysem.ts): CPython's `repr(str)`, which it ports."""
    if not isinstance(s, str):
        raise TypeError("ts2py: pyRepr of anything but a string is outside the subset")
    return repr(s)


def cmp_codepoint(a, b, *_):
    """`cmpCodepoint` (runtime-ts/src/pysem.ts): the order of CPython's `sorted()` on two strings,
    by code point; the same value the TypeScript returns (-1, 1, or the length difference)."""
    if not (isinstance(a, str) and isinstance(b, str)):
        raise TypeError("ts2py: cmpCodepoint of anything but two strings is outside the subset")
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
        raise TypeError("ts2py: process.env read by anything but a string is outside the subset")
    return _os.environ.get(name, _JS_UNDEFINED)


def packaged_assets_dir(*_):
    """`packagedAssetsDir` (runtime-ts/src/assetsseams.ts, J103-D3): the pack the installed Python
    package carries, `<bantamkit>/assets`, as the hand-written `assets_root()` spelled it
    (`Path(__file__).parent / "assets"` from `bantamkit/assets.py`). FORCED: each registry installs
    its own package. This module is `bantamkit/_generated/_ts2py_adapters.py`."""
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
        raise TypeError("ts2py: fs.readFileSync with an encoding but 'utf8' is outside the subset")
    # J95-F (F1, S2 ruled as Node): a NUL is the TypeError Node throws (`ERR_INVALID_ARG_VALUE`,
    # before any system call), which a generated `catch` takes as Node's; no `os` call is made.
    # J95-X (F1): a lone surrogate is the name the OS receives from Node (`_node_path`: U+FFFD where
    # Python cannot encode it), as every other fs adapter answers, not a ts2py refusal.
    with open(_node_path(path, "fs.readFileSync"), "rb") as handle:
        data = handle.read()
    return data.decode("utf-8", "replace")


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
            "ts2py: path.join on win32 of a path with a colon past a drive is outside the subset"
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
        raise TypeError("ts2py: path.join on win32 of a reserved device name is outside the subset")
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
                                "ts2py: path.join on win32 of a device root is outside the subset"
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
            raise TypeError("ts2py: path.join of anything but strings is outside the subset")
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
        raise TypeError(f"ts2py: {what} of anything but a string path is outside the subset")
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
        {"size", "mtimeMs", "mtimeNs", "ino", "isDirectory", "isFile", "isSymbolicLink"}
    )

    def __init__(self, st, *_):
        # J90-P7B: the five fields stored one by one (no keyword dict built per stat).
        ns = st.st_mtime_ns
        fields = self.__dict__
        fields["_js_st"] = st
        fields["size"] = _JsBigInt(st.st_size)
        fields["mtimeNs"] = _JsBigInt(ns)
        fields["mtimeMs"] = _JsBigInt(ns // 1_000_000)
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
            raise TypeError("ts2py: fs.statSync options other than bigint are outside the subset")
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
            raise TypeError("ts2py: fs.lstatSync options other than bigint are outside the subset")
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
        raise TypeError("ts2py: fs.fstatSync of anything but a descriptor is outside the subset")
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
                "ts2py: fs.readdirSync options other than withFileTypes are outside the subset"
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
        raise TypeError("ts2py: fs.mkdirSync without {recursive: true} is outside the subset")
    _os.makedirs(_node_path(path, "fs.mkdirSync"), exist_ok=True)
    return _JS_UNDEFINED


def rename_sync(old, new, *_):
    """`fs.renameSync(old, new)`: rename(2), replacing `new` (`os.replace`, which is MoveFileEx's
    replace on Windows, as libuv's rename is)."""
    _os.replace(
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
            "ts2py: fs.rmSync without exactly {force: true} or {recursive: true, force: true}"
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
            f"ts2py: fs.openSync with flags {flags!r} or that mode is outside the subset"
        )
    return _os.open(_node_path(path, "fs.openSync"), _OPEN_FLAGS[flags] | _BINARY, mode)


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
        raise TypeError("ts2py: fs.fsyncSync of anything but a descriptor is outside the subset")
    _uv_fsync(fd)
    return _JS_UNDEFINED


def close_sync(fd, *_):
    """`fs.closeSync(fd)`: `os.close`."""
    if isinstance(fd, bool) or not isinstance(fd, int):
        raise TypeError("ts2py: fs.closeSync of anything but a descriptor is outside the subset")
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
        raise TypeError("ts2py: fs.writeSync with that offset or length is outside the subset")
    if rest or not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("ts2py: fs.writeSync of anything but (fd, buffer) is outside the subset")
    return _os.write(fd, data)


def read_sync(fd, buffer, offset, length, position, *_):
    """`fs.readSync(fd, buffer, offset, length, position)`: one read of up to `length` bytes into
    `buffer[offset:]`, at `position` (pread) when it is a number, answering the count read."""
    if not isinstance(buffer, bytearray) or not all(
        isinstance(v, int) and not isinstance(v, bool) for v in (offset, length)
    ):
        raise TypeError(
            "ts2py: fs.readSync of anything but (fd, Buffer.alloc, int, int, pos)"
            " is outside the subset"
        )
    if offset < 0 or length < 0 or offset + length > len(buffer):
        raise TypeError("ts2py: fs.readSync out of the buffer's bounds is outside the subset")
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
        raise TypeError("ts2py: fs.readSync at that position is outside the subset")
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
            "ts2py: fs.appendFileSync of anything but (path, buffer) or (path, string) is outside"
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
        raise TypeError("ts2py: path.dirname of anything but a string is outside the subset")
    return _win32_dirname(path) if _os.name == "nt" else _posix_dirname(path)


def path_basename(path, *rest):
    """`path.basename(path)` (Node's lib/path.js, ported, no suffix)."""
    if rest or not isinstance(path, str):
        raise TypeError("ts2py: path.basename of anything but one string is outside the subset")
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
        raise TypeError("ts2py: zlib.gzipSync of anything but a buffer is outside the subset")
    return _gzip.compress(bytes(data), mtime=0)


def gunzip_sync(data, *rest):
    """`zlib.gunzipSync(buffer)`: every member decompressed and joined, trailing zero padding
    ignored (`gzip.decompress`). Where Node refuses, this refuses with Node's error code: empty or
    truncated input is `Z_BUF_ERROR` (CPython returns b"" for the empty one), a bad header, CRC or
    trailing garbage `Z_DATA_ERROR`. NOT exact on two hand-crafted shapes neither runtime writes
    (J88-RF F5, docs/porting.md): Node ends the input at a zero byte after a member, so a member,
    a zero, then a non-zero byte reads as that member (this refuses it), and a member, a zero, a
    second member reads as the first alone (this reads both)."""
    if rest or not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("ts2py: zlib.gunzipSync of anything but a buffer is outside the subset")
    data = bytes(data)
    if not data:
        raise _zlib_error("unexpected end of file", "Z_BUF_ERROR")
    try:
        return _gzip.decompress(data)
    except EOFError:
        raise _zlib_error("unexpected end of file", "Z_BUF_ERROR") from None
    except (OSError, _zlib.error):
        raise _zlib_error("incorrect header check", "Z_DATA_ERROR") from None


def random_bytes(size, *rest):
    """`crypto.randomBytes(size)`: `os.urandom` (both read the OS CSPRNG)."""
    if rest or isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise TypeError("ts2py: crypto.randomBytes of anything but a count is outside the subset")
    return _os.urandom(size)


def buffer_from(value, encoding=_JS_UNDEFINED, *_):
    """`Buffer.from(string, 'utf8')`: the string's UTF-8, a lone surrogate written as U+FFFD's three
    bytes (EF BF BD), as Node's encoder writes it. J94-8: `Buffer.from(buffer)` (a Buffer or a
    `Uint8Array`, no second argument): a copy of its bytes."""
    if encoding is _JS_UNDEFINED and isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value)
    if encoding == "latin1" and isinstance(value, str):
        # J96-4: `(string, 'latin1')`: one byte per UTF-16 code unit, its low 8 bits (Node's
        # `latin1` writer). docread's magic numbers are spelled this way.
        if value.isascii() or max(value) <= "\xff":
            return value.encode("latin-1")
        return bytes(ord(unit) & 0xFF for unit in _js_code_units(value))
    if not isinstance(value, str) or encoding not in (_JS_UNDEFINED, "utf8", "utf-8"):
        raise TypeError("ts2py: Buffer.from of anything but a string as utf8 is outside the subset")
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
            "ts2py: Buffer.concat of anything but a list of buffers is outside the subset"
        )
    return b"".join(items)


def buffer_alloc(size, *rest):
    """`Buffer.alloc(size)`: `size` zero bytes, writable in place (`bytearray`)."""
    if rest or isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise TypeError("ts2py: Buffer.alloc of anything but a count is outside the subset")
    return bytearray(size)


def buffer_alloc_unsafe(size, *rest):
    """`Buffer.allocUnsafe(size)` (J95-2): `size` writable bytes whose contents Node leaves
    unspecified; zero bytes here (`bytearray`), one of the contents Node may hand out. The one
    caller keeps only the bytes `readSync` filled."""
    if rest or isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise TypeError("ts2py: Buffer.allocUnsafe of anything but a count is outside the subset")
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
    without store.ts (ts2py's G2 tests; since J89-4b the committed event log imports the compiled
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
        raise TypeError("ts2py: pyPow of a negative base is outside the subset")
    try:
        return base ** float(_js_num(y))
    except OverflowError:
        return _math.inf


def py_nfkc_lower(text, *_):
    """`pyNfkcLower` (pysem.ts): `unicodedata.normalize('NFKC', text).lower()`, which it ports.

    J91-3 (#341): `str.lower` of the normalized text, the base method, so the answer is an exact
    `str` even for a `str` subclass (whose `normalize` may answer the argument itself): the row's
    `str` contract. For an exact `str` it is the same call."""
    return str.lower(_unicodedata.normalize("NFKC", text))


def py_wordchar(ch, *_):
    """`pyWordchar` (pysem.ts): `unicodedata.category(ch)[0] in 'LNM'` for one code point."""
    return _unicodedata.category(ch)[0] in "LNM"


def py_mark(ch, *_):
    """`pyMark` (pysem.ts): `unicodedata.category(ch) in ('Mn', 'Mc')` for one code point (J94-3)."""
    return _unicodedata.category(ch) in ("Mn", "Mc")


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
        raise TypeError("ts2py: pyRealpath of anything but a string path is outside the subset")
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
                "ts2py: createHash of anything but 'sha256' or 'sha1' is outside the subset"
            )
        object.__setattr__(self, "_js_hash", _HASHES[algorithm]())

    def _live(self):
        if self._js_hash is None:
            raise TypeError("ts2py: a Hash used after digest() is outside the subset")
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
                "ts2py: hash.update of anything but a string ('utf8', the default, or 'latin1')"
                " or a Buffer is outside the subset"
            )
        # Node's UTF-8, a lone surrogate as U+FFFD, under the G2 path policy (`_os_char`): a POSIX
        # surrogateescape code point is the real byte it stands for.
        self._live().update(_hash_bytes(data))
        return self

    def digest(self, encoding=_JS_UNDEFINED, *_):
        if encoding != "hex":
            raise TypeError("ts2py: hash.digest of anything but 'hex' is outside the subset")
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
    """J90-P2: `createHash(algorithm).update(data, 'utf8').digest('hex')` in one call (ts2py
    lowers that chain, `algorithm` a literal `'sha256'` or `'sha1'`, to it): a `str` is hashed as
    its bytes at once (J90-P5: any `str`, through `_hash_bytes`, not only an ASCII one); anything
    else is the three calls, with their refusals."""
    if type(data) is str:
        return _HASHES[algorithm](_hash_bytes(data)).hexdigest()
    return Hash(algorithm).update(data, "utf8").digest("hex")


def hash_hex_int(algorithm, data, digits):
    """J91-2 (#341): `parseInt(createHash(algorithm).update(data, 'utf8').digest('hex').slice(0,
    digits), 16)` in one call (ts2py lowers that chain to it, `digits` a whole literal in `[1, 13]`):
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


def _lazy_bantam_error():
    # `bantamkit.client.BantamError` is the reference; it is imported only when a generated module
    # first asks for this name, so modules that never use it do not pay for `bantamkit.client`.
    try:
        from ..client import BantamError as python_base
    except ImportError:
        # Outside the bantamkit package (ts2py's own tests): the JS face alone.
        bases = (_JsError,)
    else:
        bases = (_JsError, python_base)

    def __init__(self, message=_JS_UNDEFINED, *_):
        _JsError.__init__(self, message)
        # `this.name = new.target.name`: the constructing class's own JS name, as an own property.
        self.name = type(self)._js_name

    return type(
        "BantamError",
        bases,
        {
            "__doc__": "`BantamError` (runtime-ts/src/errors.ts): bantamkit.client.BantamError, "
            "the base it mirrors, with JS's Error face; `name` is the constructing class's name.",
            "__module__": __name__,
            "_js_name": "BantamError",
            "_js_own": frozenset(),
            "_js_own_methods": frozenset(),
            "__init__": __init__,
        },
    )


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

DocBadZipFile = _doc_error_class("BadZipFile", (_zipfile.BadZipFile,), "BadZipFile")
DocXmlParseError = _doc_error_class("ParseError", (_ET.ParseError,), "XmlParseError")
DocXmlEncodingError = _doc_error_class("LookupError", (LookupError,), "LookupError")
# `zlib.error`, whose class name is `error` (the name the reference records for it).
DocZlibError = _doc_error_class("error", (_zlib.error,), "error")
# `ZipFile.read`'s KeyError for a member it does not hold (a `RangeError` on Node).
DocZipKeyError = _doc_error_class("KeyError", (KeyError,), "RangeError")
# J103-A4 (J102-A U6 (c)): the `IndexError` `email`'s header parser lets out of the walk, restated
# so a compiled `catch` sees it (`_js_catch` hands back only a JS error); still an `IndexError`.
DocMimeHeaderIndexError = _doc_error_class("IndexError", (IndexError,), "IndexError")
DocZipMethodUnsupported = _doc_error_class(
    "ZipMethodUnsupported", (RuntimeError,), "DocumentReadError"
)


class DocZipMemberUnreadable(_JsError, RuntimeError):
    """`ZipMemberUnreadable`: `ZipFile.read`'s `RuntimeError` (encrypted, `method` undefined) or
    `NotImplementedError` (`method` the member's `compress_type`)."""

    _js_name = "ZipMemberUnreadable"
    _js_own = frozenset({"member", "method", "message", "name"})
    _js_own_methods = frozenset()
    name = "ZipMemberUnreadable"
    method = _JS_UNDEFINED

    def __init__(self, member=_JS_UNDEFINED, method=_JS_UNDEFINED, *_):
        _JsError.__init__(
            self,
            f"File {member!r} is encrypted, password required for extraction"
            if method is _JS_UNDEFINED
            else "That compression method is not supported",
        )
        self.member = member
        if method is not _JS_UNDEFINED:
            self.method = method


DocZipMemberUnreadable.__name__ = "ZipMemberUnreadable"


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
    except _zipfile.BadZipFile as error:
        raise DocBadZipFile(str(error)) from None
    except UnicodeDecodeError as error:
        raise DocZipNameNotUtf8(error.object) from None

# The classes that restate a library exception (raised `from None` in its handler, so the library
# exception is their `__context__`): what `doc_refusal_from` chains a refusal to (J96-X).
_DOC_RESTATED = (
    DocBadZipFile,
    DocMimeHeaderIndexError,
    DocXmlParseError,
    DocZlibError,
    DocZipKeyError,
    DocZipMemberUnreadable,
    DocZipNameNotUtf8,
)
# The library's own classes, for an error no `Doc*` class restated.
_DOC_LIBRARY = (_zipfile.BadZipFile, _zlib.error, _ET.ParseError, KeyError, RuntimeError)


class DocXmlElement(_JsObject):
    """`XmlElement` over an `ET.Element`: `tag`, `attrs`, `text` (the text before the first child,
    `''` for None), `children`, `get`, `find` / `first` (the first direct child with that tag) and
    `iter` (this element and its descendants in document order, `ET.Element.iter`)."""

    _js_name = "XmlElement"
    _js_own = frozenset({"tag", "attrs", "text", "children", "get", "find", "first", "iter"})
    _js_own_methods = frozenset({"get", "find", "first", "iter"})

    def __init__(self, element=None, *_):
        # `tag` and `text` are instance fields, the first thing `_js_object_get` looks at: the
        # reader reads one or both off nearly every element it is handed.
        object.__setattr__(self, "_element", element)
        object.__setattr__(self, "tag", element.tag if element is not None else None)
        object.__setattr__(self, "text", (element.text or "") if element is not None else "")

    @property
    def attrs(self):
        attrs = _JsMap()
        for key, value in self._element.attrib.items():
            attrs.set(key, value)
        return attrs

    @property
    def children(self):
        return [DocXmlElement(child) for child in self._element]

    def get(self, name, *_):
        return self._element.attrib.get(name, _JS_UNDEFINED)

    def find(self, tag, *_):
        for child in self._element:
            if child.tag == tag:
                return DocXmlElement(child)
        return _JS_UNDEFINED

    first = find

    def iter(self, tag=_JS_UNDEFINED, *_):
        found = self._element.iter() if tag is _JS_UNDEFINED else self._element.iter(tag)
        return (DocXmlElement(node) for node in found)


DocXmlElement.__name__ = "XmlElement"


def _doc_zip_read(zf, name):
    """`ZipFile.read(name)`, its library errors restated as the classes above (the four arms of
    the hand-written `_read` and `_UNREADABLE_OPTIONAL`). Anything else escapes as it did."""
    try:
        return zf.read(name)
    except KeyError as error:
        raise DocZipKeyError(str(error)) from None
    except NotImplementedError:
        raise DocZipMemberUnreadable(name, zf.getinfo(name).compress_type) from None
    except RuntimeError:
        raise DocZipMemberUnreadable(name) from None
    except _zipfile.BadZipFile as error:
        raise DocBadZipFile(str(error)) from None
    except _zlib.error as error:
        raise DocZlibError(str(error)) from None


class DocZipReader(_JsObject):
    """`ZipReader` (`zipfile.ZipFile` read-only) as a `ZipFile` over the path, which is how the
    hand-written `_zip_kind` / `_open` opened it."""

    _js_name = "ZipReader"
    _js_own = frozenset({"namelist", "infolist", "has", "declaredSize", "read", "close"})
    _js_own_methods = frozenset({"namelist", "infolist", "has", "declaredSize", "read", "close"})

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
        try:
            return self._zf.getinfo(name).file_size
        except KeyError as error:
            raise DocZipKeyError(str(error)) from None

    def read(self, name, *_):
        return _doc_zip_read(self._zf, name)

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


def doc_html_head(stripped, *_):
    return _docread_module()._HTML_HEAD.search(stripped[:2048]) is not None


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


def doc_decode_body(payload, charset, *_):
    if payload is None:
        return ""
    return _docread_module()._decoded_payload(bytes(payload), charset or "utf-8")


def doc_mime_leaves(raw, *_):
    import email
    import email.policy

    out = []
    try:
        message = email.message_from_bytes(bytes(raw), policy=email.policy.default)
        for part in message.walk():
            if part.get_content_maintype() == "multipart":
                continue
            leaf = _DocMimeLeaf(
                maintype=part.get_content_maintype(),
                subtype=part.get_content_subtype(),
                type=part.get_content_type(),
                payload=part.get_payload(decode=True),
                charset=part.get_content_charset(),
            )
            leaf.part = part
            out.append(leaf)
    except IndexError as error:
        raise DocMimeHeaderIndexError(str(error)) from None
    return out


class _DocMimeLeaf(dict):
    """A `mimeLeaves` leaf: the plain object Node answers, and (`part`, not a key) the `email`
    part it was read off, for a rebound `_decoded_body` (J96-X, `doc_decode_leaf`)."""

    __slots__ = ("part",)


def doc_decode_leaf(leaf, *_):
    docread = _docread_module()
    decoded_body = docread._decoded_body
    if decoded_body is docread._ORIGINAL["_decoded_body"]:
        return doc_decode_body(leaf["payload"], leaf["charset"])
    return decoded_body(leaf.part)


# The 26 C0 codes that are binary framing, as the hand-written `_BINARY_CONTROL` spelled them.
_DOC_TEXT_CONTROLS = (0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x1B)
_DOC_HEAD_BINARY = _re.compile(
    "["
    + "".join(_re.escape(chr(code)) for code in range(0x20) if code not in _DOC_TEXT_CONTROLS)
    + "]"
)


def doc_binary_control(text, *_):
    found = _docread_module()._BINARY_CONTROL.search(text)
    if found is None:
        return None
    return [text[: found.start()], ord(found.group())]


def doc_has_binary_control(text, *_):
    docread = _docread_module()
    original = docread._ORIGINAL
    is_binary = docread._is_binary_control
    if (
        is_binary is original["_is_binary_control"]
        and docread._TEXT_CONTROLS is original["_TEXT_CONTROLS"]
    ):
        return _DOC_HEAD_BINARY.search(text) is not None
    return any(is_binary(ch) for ch in text)


def doc_refusal_from(error, refusal, *_):
    """Raise `refusal` as the hand-written reader raised its refusals: `from None`, inside the
    handler of the library's own exception (the one a `Doc*` class restated, its `__context__`)."""
    if isinstance(error, _DOC_RESTATED):
        library = error.__context__
    elif isinstance(error, _DOC_LIBRARY):
        library = error
    else:
        library = None
    if not isinstance(library, BaseException):
        raise refusal
    try:
        raise library
    except BaseException:  # noqa: BLE001 - re-raised at once, as the refusal's context
        raise refusal from None


def doc_missing_member(zf, name, refusal, *_):
    """Raise `refusal` as `_read` did: `from None` in the handler of `getinfo`'s `KeyError`."""
    try:
        zf._zf.getinfo(name)
    except KeyError:
        raise refusal from None
    raise refusal


def doc_html_rows(markup, *_):
    return list(_docread_module().html_rows(markup))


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


# G8 DX5 / DX6 (ruled "Node" by the owner on 2026-12-10, landed in J98-2): a part whose XML
# declaration names Shift_JIS or windows-874 (by a label Node's `TextDecoder` reads it under) is
# decoded as the port decodes it, then parsed as characters; expat refused the first ("multi-byte
# encodings are not supported") and, before CPython 3.14, had no codec for the second. Each decoder
# is a CPython codec plus a rule, measured equal to Node 26's fatal `TextDecoder` over every 1- and
# 2-byte sequence, alone and followed by `a`: Shift_JIS is cp932 that refuses the single bytes
# 0x80, 0xA0, 0xFD-0xFF and maps 0x1A, 0x1C, 0x7F to U+001C, U+007F, U+001A (ICU's table);
# windows-874 is cp874 that reads the bytes it leaves undefined (0x81-0x84, 0x86-0x90, 0x98-0x9F) as the code
# points of the same value (0x85 and 0x91-0x97 keep their cp874 characters). A UTF-7
# declaration is refused, as every name neither package reads (J103-AY). EUC-JP, GBK and Big5
# (J103-A4) and GB18030 and EUC-KR (J103-AY) are routed the same way below; the sequences their
# tables still read apart are job E's (docs/porting.md, J98-2).
_DOC_XML_DECL = _re.compile(
    rb"<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*([\"'])[A-Za-z0-9._-]*\1"
    rb"(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*([\"'])([A-Za-z][A-Za-z0-9._-]*)\2)?"
    rb"(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*([\"'])(?:yes|no)\4)?[ \t\r\n]*\?>"
)
_DOC_SHIFT_JIS_LABELS = frozenset(
    {"shift-jis", "sjis", "x-sjis", "csshiftjis", "ms932", "windows-31j"}
)
_DOC_WINDOWS_874_LABELS = frozenset({"windows-874", "dos-874", "iso885911"})
_DOC_SJIS_SWAP = {0x1A: 0x1C, 0x1C: 0x7F, 0x7F: 0x1A}
# J103-A4 (#316, J102-A U1; G8 DX5, ruled "Node" on 2026-12-10): the labels Node's `TextDecoder`
# reads as EUC-JP, GBK or Big5 (after `_` -> `-`), decoded here before expat as the port decodes
# them, through the CPython codec nearest Node's table (measured over every one- and two-byte
# sequence, the 0x8F three-byte row of EUC-JP and the 0x81-0x84 four-byte rows: `euc_jp` 15,418
# sequences apart, `gb18030` 229, `cp950` 15,510, each the fewest of its candidates). The
# sequences still apart are table work, job E's; until J103-A4 pyexpat raised "multi-byte
# encodings are not supported" (or had no codec for the name).
_DOC_CJK_CODECS = {
    **dict.fromkeys(("cseucpkdfmtjapanese", "euc-jp", "x-euc-jp"), "euc_jp"),
    **dict.fromkeys(
        ("chinese", "csgb2312", "csiso58gb231280", "gb2312", "gbk", "iso-ir-58", "x-gbk"),
        "gb18030",
    ),
    **dict.fromkeys(("big5", "big5-hkscs", "cn-big5", "csbig5", "x-x-big5"), "cp950"),
    # J103-AY (J103-AR M3): the GB18030 and EUC-KR labels, routed the same way (`euc_kr` is the
    # nearer of `euc_kr` and `cp949` to Node's table, 8,831 of 66,048 one- and two-byte sequences
    # apart against 15,343); what is still apart is job E2's tables.
    "gb18030": "gb18030",
    **dict.fromkeys(
        (
            "cseuckr", "csksc56011987", "euc-kr", "iso-ir-149", "korean", "ks-c-5601-1987",
            "ks-c-5601-1989", "ksc5601", "ksc-5601", "windows-949",
        ),
        "euc_kr",
    ),
}


def _doc_decode_shift_jis(data):
    text = data.decode("cp932")
    if any(ch in text for ch in "\x80\uf8f0\uf8f1\uf8f2\uf8f3"):
        raise UnicodeDecodeError("shift_jis", data, 0, 1, "no character for this byte")
    return text.translate(_DOC_SJIS_SWAP)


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
    Now, after the DX5 / DX6 labels, the frozen 3.12 registry (`stdlib312.codec_module`, what the
    port's `pyCodecModule` reads) names the codec: UTF-8 under any of its names is strict UTF-8, a
    byte map expat accepts (`XML_EXPAT_CODECS`, generated) is read through its map, and every other
    name is `DocXmlEncodingError`, which the reader words as one refusal."""
    body = data[3:] if data[:3] == b"\xef\xbb\xbf" else data
    if body[:2] in (b"\xff\xfe", b"\xfe\xff", b"<\x00", b"\x00<"):
        return None
    if not body.startswith(b"<?xml"):
        return None
    match = _DOC_XML_DECL.match(body[:1024])
    if match is None or match.group(3) is None:
        return None
    declared = match.group(3).decode("ascii").lower()
    if declared in _DOC_EXPAT_NAMES:
        return None
    name = declared.replace("_", "-")
    try:
        if name in _DOC_SHIFT_JIS_LABELS:
            return _doc_decode_shift_jis(body)
        if name in _DOC_CJK_CODECS:
            return body.decode(_DOC_CJK_CODECS[name])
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


def doc_parse_xml(data, *_):
    data = bytes(data)
    text = _doc_xml_as_port_reads(data)
    try:
        return DocXmlElement(_ET.fromstring(data if text is None else text))
    except _ET.ParseError as error:
        raise DocXmlParseError(str(error)) from None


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
    return {"exists": library.path_exists(target), "isDir": is_dir, "size": 0}


def doc_read_prefix(path, n, *_):
    with open(py_join(path), "rb") as handle:
        return handle.read(n)


def doc_is_os_error(error, *_):
    return isinstance(error, OSError)


def doc_is_damaged_member(error, *_):
    return isinstance(error, (_zipfile.BadZipFile, _zlib.error))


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
            _zipfile.BadZipFile,
            _zlib.error,
        ),
    )


def doc_error_message(error, *_):
    return str(error)


# `sheetTally` (J96-P): the hand-written `_sheet_rows` loop, `_cell_text`, `_column` and `_clean`
# over the `ET.Element` itself. The column fold is `_column`'s (`columnIndex`'s, without its memo).
#
# J96-X: what the hand-written loops read by their module's name at call time is read off
# `bantamkit.docread` once per call (`_doc_names`): `NS_S` / `NS_W`, `XLSX_MAX_COLUMNS`,
# `UNPLACED_SHAPE` / `UNPLACED_RANGE`, `DocumentReadError`, and `_clean` / `_column`, which are
# called when a caller has rebound them and spelled inline here when they are the module's own.
_DOC_SHEET_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_DOC_CELL_REF = _re.compile(r"([A-Za-z]+)[0-9]+", _re.ASCII)
_DOC_UNPLACED_SHAPE = "the column of a cell whose reference is not letters then digits"
_DOC_UNPLACED_RANGE = "the column of a cell past XFD, the last column the format has"
_DOC_MAX_COLUMNS = 16384


def _doc_column(ref, fallback):
    if not ref:
        return fallback, ""
    match = _DOC_CELL_REF.fullmatch(ref)
    if match is None:
        return fallback, _DOC_UNPLACED_SHAPE
    letters = match.group(1)
    if len(letters) > 3:
        return fallback, _DOC_UNPLACED_RANGE
    index = 0
    for char in letters.upper():
        index = index * 26 + (ord(char) - 64)
    if index > _DOC_MAX_COLUMNS:
        return fallback, _DOC_UNPLACED_RANGE
    return index - 1, ""


def _doc_column_under(max_columns, shape, out_of_range):
    """`_doc_column` under the ceiling and sentences a caller set on `bantamkit.docread`."""

    def column(ref, fallback):
        if not ref:
            return fallback, ""
        match = _DOC_CELL_REF.fullmatch(ref)
        if match is None:
            return fallback, shape
        letters = match.group(1)
        if len(letters) > 3:
            return fallback, out_of_range
        index = 0
        for char in letters.upper():
            index = index * 26 + (ord(char) - 64)
        if index > max_columns:
            return fallback, out_of_range
        return index - 1, ""

    return column


def _doc_names():
    """The `bantamkit.docread` names the hand-written loops read at call time (J96-X)."""
    docread = _docread_module()
    original = docread._ORIGINAL
    clean = docread._clean
    column = docread._column
    if column is original["_column"]:
        if (
            docread.XLSX_MAX_COLUMNS == _DOC_MAX_COLUMNS
            and type(docread.XLSX_MAX_COLUMNS) is int
            and docread.UNPLACED_SHAPE is original["UNPLACED_SHAPE"]
            and docread.UNPLACED_RANGE is original["UNPLACED_RANGE"]
        ):
            column = _doc_column
        else:
            column = _doc_column_under(
                docread.XLSX_MAX_COLUMNS, docread.UNPLACED_SHAPE, docread.UNPLACED_RANGE
            )
    return (
        docread,
        None if clean is original["_clean"] else clean,
        column,
    )


def _doc_cell_text(cell, kind, shared, error, tags):
    is_tag, t_tag, v_tag = tags
    if kind == "inlineStr":
        node = cell.find(is_tag)
        return "" if node is None else "".join(t.text or "" for t in node.iter(t_tag))
    value = cell.find(v_tag)
    raw = "" if value is None or value.text is None else value.text
    if kind == "s":
        try:
            return shared[int(raw)]
        except (ValueError, IndexError):
            raise error(
                f"cell {cell.get('r')} indexes shared string {raw!r}, "
                f"but the table has {len(shared)} entries"
            ) from None
    if kind == "b":
        return "TRUE" if raw == "1" else "FALSE"
    return raw


def doc_shared_string_texts(root, *_):
    """`sharedStringTexts`: the hand-written `_shared_strings` loop (J96-P)."""
    ns = _docread_module().NS_S
    t_tag, r_tag = ns + "t", ns + "r"
    out = []
    for si in root._element:
        runs = []
        for child in si:  # direct <t>, or <r><t> runs. <rPh> phonetics are skipped.
            if child.tag == t_tag:
                runs.append(child.text or "")
            elif child.tag == r_tag:
                runs.extend(sub.text or "" for sub in child if sub.tag == t_tag)
        out.append("".join(runs))
    return out


_DOC_WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def doc_paragraph_rows(root, *_):
    """`paragraphRows`: the hand-written `extract_docx` loop (J96-P)."""
    docread, clean, _ = _doc_names()
    ns = docread.NS_W
    p_tag, t_tag = ns + "p", ns + "t"
    breaks = (ns + "tab", ns + "br", ns + "cr")
    rows = []
    for para in root._element.iter(p_tag):
        runs = []
        for node in para.iter():
            if node.tag == t_tag:
                runs.append(node.text or "")
            elif node.tag in breaks:
                runs.append(" ")
        if clean is None:
            text = "".join(runs).replace("\t", " ").replace("\r", " ").replace("\n", " ").strip()
        else:
            text = clean("".join(runs)).strip()
        if text:  # blank paragraphs are dropped: real Word files are full of them
            rows.append(text)
    return rows


def doc_text_rows(text, *_):
    """`textRows`: the hand-written `_text_rows` (J96-P), as a list."""
    if not text:
        return []
    if text.endswith("\n"):
        text = text[:-1]
    return [line[:-1] if line.endswith("\r") else line for line in text.split("\n")]


def _doc_js_map(counts):
    out = _JsMap()
    for key, value in counts.items():
        out.set(key, _doc_js_map(value) if isinstance(value, dict) else value)
    return out


def doc_sheet_tally(root, shared, date_styles, budget, *_):
    docread, clean, fold = _doc_names()
    ns = docread.NS_S
    error = docread.DocumentReadError
    tags = (ns + "is", ns + "t", ns + "v")
    row_tag, cell_tag = ns + "row", ns + "c"
    rows = []
    blank = 0
    dated = {}
    unplaced = {}
    duplicated = {}
    for row in root._element.iter(row_tag):
        budget["total"] += 1
        if budget["remaining"] <= 0:
            budget["dropped"] += 1
            continue
        cells = {}
        for position, cell in enumerate(row.iter(cell_tag)):
            kind = cell.get("t")
            text = _doc_cell_text(cell, kind, shared, error, tags)
            if clean is None:
                text = text.replace("\t", " ").replace("\r", " ").replace("\n", " ")
            else:
                text = clean(text)
            if not text:
                continue
            column, unplaceable = fold(cell.get("r"), position)
            if column in cells:
                duplicated[column] = duplicated.get(column, 0) + 1
            cells[column] = text
            if unplaceable:
                seen = unplaced.setdefault(unplaceable, {})
                seen[column] = seen.get(column, 0) + 1
            if kind is None or kind == "n":  # a stored number; anything else is not a serial
                try:
                    code = date_styles[int(cell.get("s") or 0)]
                except (ValueError, IndexError):
                    code = ""
                if code:
                    columns = dated.setdefault(code, {})
                    columns[column] = columns.get(column, 0) + 1
        width = max(cells) + 1 if cells else 0
        line = "\t".join(cells.get(i, "") for i in range(width))
        budget["remaining"] -= len(line) if line.isascii() else len(line.encode())
        if not line:
            blank += 1
        rows.append(line)
    return {
        "rows": rows,
        "blank": blank,
        "dated": _doc_js_map(dated),
        "unplaced": _doc_js_map(unplaced),
        "duplicated": _doc_js_map(duplicated),
    }


def doc_read_python_only(path, kind, *_):
    # As the hand-written `_EXTRACTORS` dispatched (J96-X): `extract_pdf` as the module bound it
    # at import (`_EXTRACT_PDF`), `extract_textutil` by its name at call time, each over a `Path`.
    docread = _docread_module()
    if kind == "pdf":
        return docread._EXTRACT_PDF(docread.Path(path))
    if kind in ("doc", "rtf"):
        return docread.extract_textutil(docread.Path(path), kind)
    return None


def __getattr__(name):
    # PEP 562: `BantamError` is built on first import (`from ._ts2py_adapters import BantamError`).
    if name == "BantamError":
        cls = _lazy_bantam_error()
        globals()["BantamError"] = cls
        return cls
    # J89-4a: the compiled codec's class and constant, and the hot index's constant.
    if name == "PyScalar":
        from .pyyaml import PyScalar as value
    elif name == "VALID_OUTCOMES":
        from .factfile import VALID_OUTCOMES as value
    elif name == "FactParseError":
        # J94-4: the compiled codec's refusal class, so `instanceof FactParseError` in a module
        # compiled in another call is `isinstance` of the class the codec raises.
        from .factfile import FactParseError as value
    elif name == "_PARSE_JSON_DEPTH":
        # #316 J103-AX: the name the adapter module's readers held the depth under, now the
        # generated `jsondepth` module's `PARSE_JSON_DEPTH` (read by tests of the adapter module).
        value = _parse_json_depth()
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
        raise TypeError("ts2py: a CountsView is never built in Python")

    def scan(self, *_):  # pragma: no cover - never constructed
        raise TypeError("ts2py: a CountsView is never built in Python")


# ---------------------------------------------------------------- J89-4a (#316 G3 U2): store


def homedir(*_):
    """`os.homedir()` where store.ts calls it: `str(Path.home())`, what store.py passes in each of
    those places (the hot index, the cold index, the usage ledger)."""
    return str(_pathlib.Path.home())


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
        pattern = _re.compile(r"\b(" + alternatives + r")\b", _re.IGNORECASE)
        _WORD_SEARCH[alternatives] = pattern
    if not isinstance(text, str):
        raise TypeError("ts2py: pySearchWord of anything but a string is outside the subset")
    m = pattern.search(text)
    return None if m is None else m.group(1)


def buffer_byte_length(value, encoding=_JS_UNDEFINED, *_):
    """`Buffer.byteLength(string, 'utf8')`: the length `Buffer.from(string, 'utf8')` has, a lone
    surrogate counted as U+FFFD's three bytes (as `surrogatepass` counts it too)."""
    if not isinstance(value, str) or encoding not in (_JS_UNDEFINED, "utf8", "utf-8"):
        raise TypeError(
            "ts2py: Buffer.byteLength of anything but a string as utf8 is outside the subset"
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
        raise TypeError("ts2py: writing a Map an index adapter answered is outside the subset")

    def delete(self, key):
        raise TypeError("ts2py: writing a Map an index adapter answered is outside the subset")


_FACTFILE = []


def _factfile(name):
    # The compiled codec, imported on first use and held (J89-4b: the store reads every fact through
    # these, and an import statement per call was a measurable share of a listing).
    if not _FACTFILE:
        from . import factfile as _ff

        _FACTFILE.append(_ff)
    return getattr(_FACTFILE[0], name)


def extra_of(meta, *_):
    """`extraOf` (memory/factfile.ts): `_generated/factfile.py`'s, compiled from it."""
    return _factfile("extra_of")(meta)


_PYYAML = []


def resolve_implicit_tag(value, *_):
    """`resolveImplicitTag` (memory/pyyaml.ts): `_generated/pyyaml.py`'s, compiled from it. Two
    compiled callers ask it whether a plain value is a string: the contract reader (J103-D4,
    `contractdoc.ts`) and the grants config reader (J103-B2, `grantconfig.ts`, with layers.ts)."""
    if not _PYYAML:
        from . import pyyaml as _yaml

        _PYYAML.append(_yaml)
    return _PYYAML[0].resolve_implicit_tag(value)


def _factcodec():
    # J89-4b: inside the bantamkit package the store reads and writes through
    # `bantamkit.memory.factcodec` (the compiled codec over Python values, its cache, and since
    # J103-B1 / owner ruling R5 no PyYAML fallback; the `!!set` hold went in J103-B5, ruling Q4);
    # outside it (ts2py's own tests) the compiled codec alone. Imported late: factcodec imports
    # the store.
    try:
        from ..memory import factcodec as codec
    except ImportError:
        return None
    return codec


def format_fact(fact, *_):
    """`formatFact` (factfile.ts): in bantamkit, `factcodec.held_fact_text` -- the compiled
    `format_fact` over the Python values the fact stands for (an opaque value's own object), so
    the bytes are `fact_text`'s (J89-4b), and a value the codec refuses raises its sentence, as
    Node's does (J103-B1, owner ruling R5: no `yaml.safe_dump` fallback); elsewhere
    `_generated/factfile.py`'s, compiled from it."""
    codec = _factcodec()
    if codec is None:
        return _factfile("format_fact")(fact)
    return codec.held_fact_text(fact)


def lifecycle_of(meta, *_):
    """`lifecycleOf` (factfile.ts): `_generated/factfile.py`'s, compiled from it."""
    return _factfile("lifecycle_of")(meta)


def parse_frontmatter(front, *_):
    """`parseFrontmatter` (factfile.ts): in bantamkit, `factcodec.held_frontmatter` -- what
    `load_frontmatter` reads (the compiled codec, cached, in the codec's shape; J89-4b). Since
    J103-B1 (owner ruling R5) a frontmatter the codec refuses raises its `FactParseError`, as
    Node's does (a `!!set` value too since J103-B5, owner ruling Q4: the named hold is gone).
    Elsewhere `_generated/factfile.py`'s, compiled from it."""
    codec = _factcodec()
    if codec is None:
        return _factfile("parse_frontmatter")(front)
    return codec.held_frontmatter(front)


def parse_frontmatter_codec(front, *_):
    """`parseFrontmatterCodec` (factfile.ts, J94-4): `_generated/factfile.py`'s `parse_frontmatter`
    alone, with no PyYAML fallback (the hook's native mirror reads with it, J103-B1), so a
    frontmatter the codec refuses raises its `FactParseError` as Node's does."""
    return _factfile("parse_frontmatter")(front)


def parse_frontmatter_flat(front, *_):
    """`parseFrontmatterFlat` (factfile.ts, J103-B6): `_generated/factfile.py`'s
    `parse_frontmatter_flat` alone, the #120 language `parseFrontmatter` had before J103-B6, with
    no PyYAML fallback (the skill file's reader: owner ruling 2026-11-30, Python as Node)."""
    return _factfile("parse_frontmatter_flat")(front)


def is_text_key(key, *_):
    """`isTextKey` (factfile.ts, J94-4): `_generated/factfile.py`'s, compiled from it."""
    return _factfile("is_text_key")(key)


def well_formed(text, *_):
    """`wellFormed` (factfile.ts, J94-4): `_generated/factfile.py`'s, compiled from it.

    J94-4P: a `str` holding no code point in U+D800..U+DFFF (the strict UTF-8 encode) is answered
    as it is: its UTF-16 units hold surrogates only in the pairs of its astral characters, so the
    lone-surrogate pattern matches nothing and the compiled `replace` answers the same string.
    J94-7P: that test (the strict UTF-8 encode) written inline, one call fewer per string."""
    if type(text) is str:
        try:
            text.encode("utf-8")
        except UnicodeEncodeError:
            pass
        else:
            return text
    return _factfile("well_formed")(text)


def py_list(value, *_):
    """`pyList` (factfile.ts): `_generated/factfile.py`'s, compiled from it."""
    return _factfile("py_list")(value)


def py_split(text, sep, maxsplit, *_):
    """`pySplit` (factfile.ts): `_generated/factfile.py`'s, compiled from it."""
    return _factfile("py_split")(text, sep, maxsplit)


def split_fact_text(text, *_):
    """`splitFactText` (factfile.ts, J103-B6): `_generated/factfile.py`'s, compiled from it."""
    return _factfile("split_fact_text")(text)


def py_truthy(value=_JS_UNDEFINED, *_):
    """`pyTruthy` (factfile.ts): `_generated/factfile.py`'s, compiled from it."""
    return _factfile("py_truthy")(value)


def today_local(*args):
    """`todayLocal` (factfile.ts): `_generated/factfile.py`'s, compiled from it."""
    return _factfile("today_local")(*args[:1])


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
        raise TypeError(f"ts2py: {what} of anything but a string path is outside the subset")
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
        raise TypeError("ts2py: pyLexists of anything but a string path is outside the subset")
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
    """`pyReplace` (pyfs.ts): `os.replace`, which it ports."""
    _os.replace(_store_path(source, "pyReplace"), _store_path(target, "pyReplace"))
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
    """`pyWriteText` (pyfs.ts): `Path.write_text(text, encoding='utf-8')`."""
    _pathlib.Path(_store_path(path, "pyWriteText")).write_text(text, encoding="utf-8")
    return _JS_UNDEFINED


def py_write_text_atomic(path, text, *_):
    """`pyWriteTextAtomic` (pyfs.ts), the port of store.py's `_write_text_atomic` (J89-1F), carried
    here statement for statement: `<path>.<pid>.<8 hex>.tmp` opened `x`, the buffered writer writes
    every byte, `os.replace` onto `path`; on any failure the temp is unlinked and the error goes on
    up, so `path` holds the old bytes or the new ones, never a prefix."""
    path = _store_path(path, "pyWriteTextAtomic")
    tmp = _pathlib.Path(f"{path}.{_os.getpid()}.{_secrets.token_hex(4)}.tmp")
    try:
        with tmp.open("x", encoding="utf-8") as fh:
            fh.write(text)
        tmp.replace(path)
    except BaseException:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise
    return _JS_UNDEFINED


def py_os_error_text(error, *_):
    """`pyOSErrorText` (pyfs.ts, J89-4b): `str(e)` of the CPython `OSError`, which `PyOSError` ports
    and whose `message` the port's constructor builds as `OSError.__str__` does."""
    if not isinstance(error, OSError):
        raise TypeError("ts2py: pyOSErrorText of anything but an OSError is outside the subset")
    return str(error)


def py_os_error_strerror(error, *_):
    """`pyOSErrorStrerror` (pyfs.ts, J89-4b): the CPython `OSError`'s `strerror`, as the reference's
    f-string prints it (an `OSError` built without one prints `None`; a port's always has one)."""
    if not isinstance(error, OSError):
        raise TypeError("ts2py: pyOSErrorStrerror of anything but an OSError is outside the subset")
    return str(error.strerror)


def sorted_path_names(names, *_):
    """`sortedPathNames` (pyfs.ts): `sorted(directory / name for name in names)` reduced to the
    names: stable, by `os.path.normcase` of each, by code point."""
    return sorted(names, key=_os.path.normcase)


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
        raise TypeError("ts2py: parseJson of anything but a string is outside the subset")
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
    raise TypeError("ts2py: parseJsonJs of a " + kind.__name__ + " is outside the subset")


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
        raise TypeError("ts2py: parseJsonJs of anything but a string is outside the subset")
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
            raise TypeError("ts2py: dumpJson of anything but a PyValue is outside the subset")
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
        raise TypeError("ts2py: dumpJson with those options is outside the subset")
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
            "ts2py: encodeBasestringAscii of anything but a string is outside the subset"
        )
    return _json.encoder.encode_basestring_ascii(text)


def py_decode_utf8(data, *_):
    """`pyDecodeUtf8` (runtime-ts/src/memory/pyfs.ts): `bytes.decode('utf-8')`, strict, a leading
    BOM kept, which it ports; a refusal is `PyUnicodeDecodeError` with CPython's message."""
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("ts2py: pyDecodeUtf8 of anything but a Buffer is outside the subset")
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
            "ts2py: fs.writeFileSync of anything but (path, string[, 'utf8']), (path, string,"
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
# `parseConfigDocument` are generated code and their adapters (`yaml.safe_load`) are retired. Its
# one import outside the call is the codec's resolver, `resolve_implicit_tag` (one row with the
# contract reader's, J103-D4; defined beside `extra_of`).


def py_is_file(path, *_):
    """`pyIsFile` (pyfs.ts): `Path.is_file()`, which it ports — 3.12's (`stdlib312.path_is_file`)."""
    return _stdlib312().path_is_file(_pathlib.Path(path))


def py_stat_is_file(path, *_):
    """`pyStatIsFile` (pyfs.ts): `stat.S_ISREG(os.stat(path).st_mode)` over the string as given (no
    `Path`, so a trailing separator reaches the OS), with `Path.is_file()`'s 3.12 swallow set."""
    try:
        mode = _os.stat(path).st_mode
    except OSError as e:
        if getattr(e, "errno", None) in (
            _errno.ENOENT,
            _errno.ENOTDIR,
            _errno.EBADF,
            _errno.ELOOP,
        ) or getattr(e, "winerror", None) in (21, 123, 1921):
            return False
        raise
    return _stat.S_ISREG(mode)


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
# line v0.40.0's hook log carried for an uncaught one.
_PyResolveRuntimeError.__module__ = "builtins"
_PyResolveRuntimeError.__qualname__ = "RuntimeError"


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
_PyResolveValueError.__qualname__ = "ValueError"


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


# J89-5c (#316 G3 U3: memory/dream). `dreamre.ts`'s patterns are ports of `dream.py`'s, so these are
# `dream.py`'s own CPython patterns, unchanged.
_DREAM_RELATIVE = _re.compile(
    r"\b(?P<simple>today|tonight|yesterday|tomorrow)\b"
    r"|\b(?P<now>right\s+now|just\s+now)\b"
    r"|\b(?P<count>\d+)\s+(?P<unit>days?|weeks?)\s+ago\b",
    _re.IGNORECASE,
)
_DREAM_UNRESOLVED = _re.compile(
    r"\brecently\b"
    r"|\b(?:last|this|next)\s+(?:week|month|year|quarter|night|session|time)\b"
    r"|\b\d+\s+(?:months?|years?)\s+ago\b",
    _re.IGNORECASE,
)
_DREAM_STAMPED = _re.compile(r"\s*\(\d{4}-\d{2}-\d{2}\)")
_DREAM_BULLET = _re.compile(r"^(?:[-*+]\s+|#+\s+)")
_DREAM_SLOT = _re.compile(r"^(?P<subject>[^:\n]{1,60}?)\s*:\s*(?P<value>\S.*)$")
_DREAM_SPACES = _re.compile(r"\s+")


def _dream_text(name, text):
    if not isinstance(text, str):
        raise TypeError(f"ts2py: {name} of anything but a string is outside the subset")
    return text


def py_relative_scan(body, *_):
    """`pyRelativeScan` (dreamre.ts): `_RELATIVE.finditer(body)`, each match with the body from the
    previous match's end to its own (`lead`), whether `_STAMPED.match(body[end:])` holds, and its
    groups; the body after the last match is `tail`."""
    body = _dream_text("pyRelativeScan", body)
    matches = []
    position = 0
    for m in _DREAM_RELATIVE.finditer(body):
        end = m.end()
        matches.append(
            {
                "lead": body[position:end],
                "term": m.group(0),
                "stamped": _DREAM_STAMPED.match(body, end) is not None,
                "simple": m.group("simple"),
                "now": m.group("now") is not None,
                "digits": m.group("count"),
                "unit": m.group("unit"),
            }
        )
        position = end
    return {"matches": matches, "tail": body[position:]}


def py_unresolved_terms(body, *_):
    """`pyUnresolvedTerms` (dreamre.ts): every `_UNRESOLVED` match's text, in order."""
    body = _dream_text("pyUnresolvedTerms", body)
    return [m.group(0) for m in _DREAM_UNRESOLVED.finditer(body)]


def py_slot_groups(text, *_):
    """`pySlotGroups` (dreamre.ts): `_SLOT.match(_BULLET.sub('', text))` as `[subject, value]`, or
    `null`."""
    text = _dream_text("pySlotGroups", text)
    m = _DREAM_SLOT.match(_DREAM_BULLET.sub("", text))
    return None if m is None else [m.group("subject"), m.group("value")]


def py_sub_spaces(text, *_):
    """`pySubSpaces` (dreamre.ts): `re.sub(r"\\s+", " ", text)`."""
    return _DREAM_SPACES.sub(" ", _dream_text("pySubSpaces", text))


def py_int_digits(text, *_):
    """`pyIntDigits` (dreamre.ts): CPython's `int(text)` (its `ValueError` included, but for a run
    of digits past the int-string limit), as a double; past the largest double, infinity."""
    text = _dream_text("pyIntDigits", text)
    try:
        n = int(text)
    except ValueError:
        # J89-5d (ruled: a crash is a bug): a run of digits past CPython's int-string limit
        # (`sys.get_int_max_str_digits()`, 4,300) is read as `pyIntDigits` reads it, the limit
        # left where it is: its leading zeros dropped, its value past the largest double infinity.
        if not text.isdecimal():
            raise
        digits = "".join(str(_unicodedata.decimal(ch)) for ch in text).lstrip("0")
        if len(digits) > 400:
            return _math.inf
        n = int(digits or "0")
    try:
        return float(n)
    except OverflowError:
        return _math.inf


def format_fixed3(value, *_):
    """`formatFixed3` (dreamre.ts): `f"{value:.3f}"`, no sign on a value that rounds to zero."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TypeError("ts2py: formatFixed3 of anything but a number is outside the subset")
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
            raise TypeError("ts2py: path.resolve of anything but strings is outside the subset")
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
        raise TypeError("ts2py: pyLower of anything but a string is outside the subset")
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
        raise TypeError("ts2py: nodeRealpath of anything but a string path is outside the subset")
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
        raise TypeError("ts2py: dumpJsValue with those options is outside the subset")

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


def rmdir_sync(path, *rest):
    """`fs.rmdirSync(path)`: rmdir(2), which `os.rmdir` calls (ENOTEMPTY / ENOTDIR / ENOENT as the
    OS answers); options (`recursive`) are outside the subset."""
    if rest:
        raise TypeError("ts2py: fs.rmdirSync options are outside the subset")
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
        raise TypeError("ts2py: path.relative of anything but strings is outside the subset")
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


class _SkillreportDeps(_JsObject):
    """`skillreportDeps` (runtime-ts/src/skillreportdeps.ts): the host adapter the skill audit
    gathers through, one object a Node test swaps `selectAdapter` on. Here it is the shim's
    `bantamkit.skillreport._select_seam`: the generated `selectAdapter`, or the shim's
    `select_adapter` when a test patched that name (`test_run_live_never_raises`), looked up
    when called (J94-9)."""

    _js_name = "Object"
    _js_own = frozenset({"selectAdapter"})
    _js_own_methods = frozenset({"selectAdapter"})

    def selectAdapter(self, home, *_):
        from bantamkit import skillreport as _skillreport

        return _skillreport._select_seam(home)


skillreportDeps = _SkillreportDeps()


def cold_error_text(error, *_):
    """`coldErrorText` (runtime-ts/src/storage/coldfs.ts): the text a `ColdIndexError` quotes,
    `str(e)` as the reference quoted it (`f"... unreadable: {e}"`): an OSError CPython's `str(e)`
    (which a `PyOSError`'s message is in Node), a `PyUnicodeDecodeError` CPython's decoder message
    (both runtimes). A text that is not JSON never reaches it since J90-3F: `coldindex.ts` throws
    its own `COLD_NOT_JSON` sentence, so neither parser's wording is quoted
    (`--suite storage-cold`)."""
    return str(error)


def _fsync_dir(directory):
    """`retentionfs.ts`'s `fsyncDir`: the reference's `_fsync_dir`. POSIX only."""
    if _os.name == "nt":
        return
    try:
        fd = _os.open(directory, _os.O_RDONLY)
    except OSError:
        return
    try:
        _uv_fsync(fd)
        retentionFs.syncs += 1
    except OSError:
        pass
    finally:
        _os.close(fd)


class _RetentionFs(_JsObject):
    """`retentionFs` (runtime-ts/src/storage/retentionfs.ts): the archive's one write, temp then
    rename, fsynced (the file, then its directory on POSIX), the reference's `_write_archive`
    statement for statement (J69-8); the gzip is `gzip_sync`'s (the `gzipSync` row: the compressed
    bytes are RULED, the data they hold the same). `syncs` counts the syncs made. `os.fsync`,
    `os.replace` and `os.unlink` are looked up when called, so a test that patches `os` sees
    them; a test swaps `writeArchive` to make the write fail, as Node's test does."""

    _js_name = "Object"
    _js_own = frozenset({"syncs", "writeArchive"})
    _js_own_methods = frozenset({"writeArchive"})

    def __init__(self):
        self.syncs = 0

    def writeArchive(self, target, data, *_):
        target = _node_path(target, "retentionFs.writeArchive")
        directory = _os.path.dirname(target)
        _pathlib.Path(directory).mkdir(parents=True, exist_ok=True)
        tmp = _os.path.join(directory, f"{_os.path.basename(target)}.{_os.getpid()}.tmp")
        # compressed before the temp is opened (J90-3F), as Node's: a live writer's temp is never
        # idle, so the stale-temp sweep (`removeStaleTemps`) never meets one
        gz = gzip_sync(data)
        try:
            with open(tmp, "wb") as handle:
                handle.write(gz)
                handle.flush()
                _uv_fsync(handle.fileno())
                self.syncs += 1
            _os.replace(tmp, target)
            _fsync_dir(directory)
        except OSError:
            try:
                _os.unlink(tmp)
            except OSError:
                pass
            raise
        return _JS_UNDEFINED


retentionFs = _RetentionFs()


def spawn_retention_child(cwd, home, *_):
    """`spawnRetentionChild` (runtime-ts/src/storage/retentionspawn.ts): the reference's spawn
    (`maybe_spawn`): `python -m bantamkit.storage.retention <cwd> <home>`, detached and silent
    (stdin, stdout, stderr to the null device; a new session on POSIX, a detached process group on
    Windows), never waited for. True once started; False when the spawn fails in any way (the
    reference answered `failed` for any exception, as `maybeSpawn` answers for a missing child
    script or a spawn that throws)."""
    import subprocess
    import sys

    kwargs = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
        "close_fds": True,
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
            [sys.executable, "-m", "bantamkit.storage.retention", _os_text(cwd), _os_text(home)],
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



# ---------------------------------------------------------- J95-7 (#316 G7): hookio.ts


def hook_write_stdout(text, *_):
    """`writeStdout` (runtime-ts/src/hookio.ts): the hand-written hook's `_emit`/`_emit_text`, the
    text's strict UTF-8 bytes on `sys.stdout.buffer`, flushed."""
    import sys as _sys

    _sys.stdout.buffer.write(text.encode("utf-8"))
    _sys.stdout.buffer.flush()
    return _JS_UNDEFINED


def hook_set_env(name, value, *_):
    """`setEnv` (runtime-ts/src/hookio.ts): `os.environ[name] = value`."""
    _os.environ[name] = value
    return _JS_UNDEFINED


def hook_update_signal(home, warn, *_):
    """`updateSignal` (runtime-ts/src/hookio.ts): node-only by ruling Q2.4, no line."""
    return {"line": None, "state": None, "probe": "node-only"}


def _hook_decoded(raw):
    if raw is None:
        return ""
    if isinstance(raw, bytes):
        return raw.decode("utf-8", "replace")
    return str(raw)


def hook_compact_child(store_root, budget, reserve, *_):
    """`compactChild` (runtime-ts/src/hookio.ts): `python -m bantamkit.memory compact`, the
    hand-written `_compact_if_needed`'s child: utf-8 with replacement, bounded at 8 s."""
    import subprocess as _subprocess
    import sys as _sys

    command = [
        _sys.executable,
        "-m",
        "bantamkit.memory",
        "compact",
        "--store",
        str(store_root),
        "--budget",
        _js_str(budget),
        "--reserve",
        _js_str(reserve),
    ]
    try:
        done = _subprocess.run(  # argv list, no shell, all values ours
            command,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=8.0,
            check=False,
        )
        status = done.returncode
        out = f"{done.stdout or ''}{done.stderr or ''}".strip()
    except _subprocess.TimeoutExpired as e:
        status = None
        out = f"{_hook_decoded(e.stdout)}{_hook_decoded(e.stderr)}".strip()
    except OSError as e:
        status = None
        out = str(e) or e.__class__.__name__
    return {"status": status, "out": out}


def hook_dream_child(cwd, *_):
    """`dreamChild` (runtime-ts/src/hookio.ts): `python -c _DREAM_CHILD cwd`, the hand-written
    `_maybe_dream`'s child and fields, bounded by the hand-written hook's own `_dream_timeout_ms`
    (read from there, so the env name stays out of this module, which `memory/divergence.py`'s
    writer-lever scan reads)."""
    import signal as _signal
    import subprocess as _subprocess
    import sys as _sys

    from bantamkit.hookadapter import _DREAM_CHILD, _dream_timeout_ms

    status = None
    sig = None
    timed_out = False
    stdout = ""
    stderr = ""
    try:
        done = _subprocess.run(  # argv list, no shell, the script is ours
            # J95-X (F1): the cwd as Node's spawn writes an argv string (`_os_text`: an unencodable
            # lone surrogate is U+FFFD), where CPython's own encode raised `UnicodeEncodeError`.
            [_sys.executable, "-c", _DREAM_CHILD, _os_text(cwd)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=_dream_timeout_ms() / 1000.0,
            check=False,
        )
        status = done.returncode
        stdout, stderr = done.stdout or "", done.stderr or ""
        if status is not None and status < 0:
            try:
                sig = _signal.Signals(-status).name
            except ValueError:
                sig = None
    except _subprocess.TimeoutExpired as e:
        timed_out = True
        stdout, stderr = _hook_decoded(e.stdout), _hook_decoded(e.stderr)
    except OSError as e:
        stderr = str(e) or e.__class__.__name__
    return {
        "stdout": stdout,
        "status": status,
        "signal": sig,
        "timedOut": timed_out,
        "error": stderr.strip()[:400],
    }


def hook_context_weight(*_):
    """`contextWeight` (runtime-ts/src/hookio.ts): the shim's `retrieval.W_CONTEXT`, read now."""
    from bantamkit.memory import retrieval as _retrieval

    return _retrieval.W_CONTEXT


def hook_native_realpath(filename, *_):
    """`nativeRealpath` (runtime-ts/src/hookio.ts): `os.path.realpath`; on Windows `realDir`, as
    Node answers there (J95-F, owner ruling 2026-12-05 "win32 realpath as Node"): the native
    realpath, else `path.resolve`. Unmeasured on Windows."""
    if _os.name == "nt":
        try:
            return realpath_sync_native(filename)
        except Exception:  # noqa: BLE001 - `realDir`'s bare catch
            return path_resolve(filename)
    return _os.path.realpath(filename)


def hook_same_store(store, profile, *_):
    """`sameStore` (runtime-ts/src/hookio.ts): `os.path.realpath` of both, compared, the answer both
    runtimes give since the owner's ruling G7-1 of 2026-12-10 (Node's `nativeRealpath` of both;
    J98-1). J95-X (F1): of each path as the OS receives it (`_os_text`, the G2 path policy
    `py_realpath` follows), so a cwd holding a lone surrogate CPython cannot encode no longer raises
    `UnicodeEncodeError` here."""
    return _os.path.realpath(_os_text(store)) == _os.path.realpath(_os_text(profile))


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
    raise TypeError("ts2py: toJs of anything but a PyValue is outside the subset")


def to_js(value, *_):
    """`toJs` (runtime-ts/src/pyjson.ts): a `PyValue` as plain JS, an int as the double
    `Number()` makes of it (`_js_num`: past 2**53 rounded, past the double range an infinity), a
    dict as a plain object with an own data property per key (`__proto__` included) in the
    dict's order."""
    if not (isinstance(value, dict) and "t" in value):
        raise TypeError("ts2py: toJs of anything but a PyValue is outside the subset")
    return _to_js(value)


def repr_value(value, *_):
    """`reprValue` (runtime-ts/src/pyjson.ts): CPython's `repr()` of the value the tag holds, which
    it ports (`None`, `True`, an int's digits, `repr(float)`, `repr(str)`, a list `[a, b]`, a dict
    `{'k': v}` in its order)."""
    if not (isinstance(value, dict) and "t" in value):
        raise TypeError("ts2py: reprValue of anything but a PyValue is outside the subset")
    return repr(_untagged(value))


def pysem_truthy(value=_JS_UNDEFINED, *_):
    """`pyTruthy` (runtime-ts/src/pysem.ts): CPython's `bool()` of the value the tag holds, which it
    ports; `undefined` (a key `dict.get` would answer None for) is False."""
    if value is _JS_UNDEFINED:
        return False
    if not (isinstance(value, dict) and "t" in value):
        raise TypeError("ts2py: pyTruthy of anything but a PyValue is outside the subset")
    tag = value["t"]
    if tag == "null":
        return False
    if tag == "int":
        return value["v"].value != 0
    if tag == "dict":
        return len(value["v"]) > 0
    return bool(value["v"])


_WORKPLAN = []


def workplan_plan(nodes, *_):
    """`plan` (runtime-ts/src/workplan.ts): `_generated/workplan.py`'s, compiled from it (in a call
    of its own, #314), so both runtimes run one TypeScript."""
    if not _WORKPLAN:
        from . import workplan as _wp

        _WORKPLAN.append(_wp)
    return _WORKPLAN[0].plan(nodes)


# ------------------------------------------------------- J93-4 (#316 G5): shiftwork, the I/O half


def parse_json_host_depth(text, *_):
    """`parseJsonHostDepth` (runtime-ts/src/pyjson.ts): `json.loads(text)` as `shiftwork.py` called
    it for the checkpoint and every ledger line, read to CPython's own depth (no `_json_too_deep`:
    the J93-2 ruling for a checkpoint past both limits is that each side raises its own class, so
    `RecursionError` goes on up as it did), answered tagged as `parse_json` answers; a malformed
    text is `PyJSONDecodeError` with CPython's message."""
    if not isinstance(text, str):
        raise TypeError("ts2py: parseJsonHostDepth of anything but a string is outside the subset")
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
            "ts2py: parseJsonPlainHostDepth of anything but a string is outside the subset"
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


def py_append_text(path, text, *_):
    """`pyAppendText` (pyfs.ts): `Path(path).open("a", encoding="utf-8").write(text)`, which it ports
    (the ledger's append in `shiftwork.py`: one open, write and close per line)."""
    with _pathlib.Path(path).open("a", encoding="utf-8") as handle:
        handle.write(text)
    return _JS_UNDEFINED


def py_write_text_exclusive(path, text, *_):
    """`pyWriteTextExclusive` (pyfs.ts): `Path(path).open("x", encoding="utf-8").write(text)`, which
    it ports (`shiftwork.py`'s checkpoint temp)."""
    with _pathlib.Path(path).open("x", encoding="utf-8") as handle:
        handle.write(text)
    return _JS_UNDEFINED


def py_write_bytes_exclusive(path, text, *_):
    """`pyWriteBytesExclusive` (pyfs.ts): `Path(path).open("xb").write(text.encode("utf-8"))`, which
    it ports (`shiftwork.py`'s draft temps)."""
    with _pathlib.Path(path).open("xb") as handle:
        handle.write(text.encode("utf-8"))
    return _JS_UNDEFINED


def py_write_exclusive_synced(path, text, newlines, *_):
    """`pyWriteExclusiveSynced` (pyfs.ts, #351 item 1): `py_write_text_exclusive` (`newlines`) or
    `py_write_bytes_exclusive`, then the buffer flushed and `os.fsync` of the descriptor before the
    close, so the rename that follows publishes blocks that are on the disk. The OSError of the
    open, the write or the fsync is CPython's own, as before."""
    target = _pathlib.Path(path)
    if newlines:
        with target.open("x", encoding="utf-8") as handle:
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


def py_read_bytes_equal(path, text, *_):
    """`pyReadBytesEqual` (pyfs.ts): `Path(path).read_bytes() == text.encode("utf-8")`, which it
    ports (`shiftwork.py`'s existing-brief test)."""
    return _pathlib.Path(path).read_bytes() == text.encode("utf-8")


def py_os_error_at(error, path, *_):
    """`pyOSErrorAt` (pyfs.ts): `shiftwork.py`'s `_at`, `str(OSError(e.errno, e.strerror, path))`
    (with `winerror` when the error has one; `str(e)` for an error with no errno)."""
    if not isinstance(error, OSError):
        raise TypeError("ts2py: pyOSErrorAt of anything but an OSError is outside the subset")
    if error.errno is None:
        return str(error)
    winerror = getattr(error, "winerror", None)
    if winerror is not None:
        return str(OSError(error.errno, error.strerror, str(path), winerror))
    return str(OSError(error.errno, error.strerror, str(path)))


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
                "ts2py: spawnSync of anything but a relay probe's call is outside the subset"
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
        raise TypeError("ts2py: spawnSync of anything but git's calls is outside the subset")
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
    raise TypeError("ts2py: spawnSync of anything but git's calls is outside the subset")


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
    import subprocess as _subprocess
    import threading as _threading

    try:
        child = _subprocess.Popen(  # argv list, no shell
            argv,
            cwd=cwd,
            env=env,
            stdin=_subprocess.DEVNULL,
            stdout=_subprocess.PIPE,
            stderr=_subprocess.PIPE,
            **_no_window(),
        )
    except OSError as error:
        return {"status": None, "signal": None, "error": error, "stdout": None}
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
    }


def access_sync(path, mode=_JS_UNDEFINED, *rest):
    """`fs.accessSync(path, X_OK)` (J95-4, touch/repo's stat walk, POSIX only): `access(2)` with
    the real uid, which `os.access` calls. A path that cannot be stat'ed raises that OSError
    (ENOENT, ENOTDIR, as Node's binding gets them); one this user may not execute is EACCES. J95-6:
    `R_OK` (4) too (hooknative's `readableFile`), one this user may not read being EACCES. Only the
    `X_OK` (1) and `R_OK` (4) modes are in the subset."""
    if rest or isinstance(mode, bool) or mode not in (1, 4):
        raise TypeError(
            "ts2py: fs.accessSync with a mode other than X_OK or R_OK is outside the subset"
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


def py_resolve_target(path, *_):
    """`pyResolveTarget` (pyfs.ts): `shiftwork.py`'s `_real_target`, which it ports: `Path.resolve()`
    (3.12's, `stdlib312.path_resolve`) as a string, or `path` as given when that raises `OSError`
    or `RuntimeError` (a symlink loop)."""
    try:
        return str(_stdlib312().path_resolve(path))
    except (OSError, RuntimeError):
        return path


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
        raise TypeError("ts2py: fs.realpathSync options are outside the subset")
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
        raise TypeError("ts2py: fs.realpathSync.native options are outside the subset")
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


def py_starts_with_space(s, *_):
    """`pyStartsWithSpace` (pysem.ts): `s[:1].isspace()`, an exact `bool` for a `str` (J94-5)."""
    if type(s) is not str:
        raise TypeError("ts2py: pyStartsWithSpace of anything but a string is outside the subset")
    return s[:1].isspace()


def py_is_alpha(ch, *_):
    """`pyIsAlpha` (pysem.ts): `ch.isalpha()` for one code point, an exact `bool` (J94-5)."""
    if type(ch) is not str:
        raise TypeError("ts2py: pyIsAlpha of anything but a string is outside the subset")
    return ch.isalpha()


def py_starts_with_alpha(s, *_):
    """`pyStartsWithAlpha` (pysem.ts): `s[:1].isalpha()`, an exact `bool` for a `str` (J94-5P)."""
    if type(s) is not str:
        raise TypeError("ts2py: pyStartsWithAlpha of anything but a string is outside the subset")
    return s[:1].isalpha()


def py_ends_with_alpha(s, *_):
    """`pyEndsWithAlpha` (pysem.ts): `s[-1:].isalpha()`, an exact `bool` for a `str` (J94-5P)."""
    if type(s) is not str:
        raise TypeError("ts2py: pyEndsWithAlpha of anything but a string is outside the subset")
    return s[-1:].isalpha()


def py_has_alnum(s, *_):
    """`pyHasAlnum` (pysem.ts): `any(c.isalnum() for c in s)`, an exact `bool` (J94-5)."""
    if type(s) is not str:
        raise TypeError("ts2py: pyHasAlnum of anything but a string is outside the subset")
    return any(c.isalnum() for c in s)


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
        raise TypeError("ts2py: fs.mkdtempSync with options is outside the subset")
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
        raise TypeError("ts2py: assignOwn of anything but two plain objects is outside the subset")
    target.update(source)
    return _JS_UNDEFINED


def py_cut(s, n, *_):
    """`pyCut` (runtime-ts/src/pysem.ts, J94-7P): CPython's `s[:n]` for an `int` `n` >= 0, the
    first `n` code points (a lone surrogate one of them), which `[...s].slice(0, n).join('')` ports;
    anything else refused (TypeError)."""
    if type(s) is not str or type(n) is not int or n < 0:
        raise TypeError("ts2py: pyCut of anything but a string and a count is outside the subset")
    return s[:n]


def py_lstrip(s, *_):
    """`pyLstrip` (runtime-ts/src/pysem.ts): CPython's `str.lstrip()` with no argument, which it
    ports; anything but a `str` refused (TypeError)."""
    if type(s) is not str:
        raise TypeError("ts2py: pyLstrip of anything but a string is outside the subset")
    return s.lstrip()


def path_is_absolute(p, *_):
    """`path.isAbsolute(p)`: lib/path.js. POSIX: the first character is `/`. Windows: the first
    character is `/` or `\\`, or a drive letter, `:` and one of them (`win32.isAbsolute`, ported
    statement for statement; CPython's `ntpath.isabs` changed its answer for `\\x` in 3.13, so it
    is not used)."""
    if type(p) is not str:
        raise TypeError("ts2py: path.isAbsolute of anything but a string is outside the subset")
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
        raise TypeError("ts2py: fs.symlinkSync types other than dir/file are outside the subset")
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
        raise TypeError("ts2py: fs.readlinkSync options are outside the subset")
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


# J97-2 (#316 G9): the version compare's seams (`runtime-ts/src/versionseams.ts`, not compiled).
# The hand-written `selfupdate._version_key` and the tuple order its `compare_versions` took,
# with V1-V4 (J97-1) as the owner ruled them on 2026-12-10 (J97-L): a number is ASCII digits only
# (V2, V3 as Node) and exact (V1 as Python); text orders by code point (V4 as Python).


def vc_version_key(version, *_):
    """`versionKey(version)`: split on `.`; a part of ASCII digits only is `(0, int(part), '')`
    (exact past 2**53), anything else `(1, 0, part)`. Until J97-L `str.isdigit()` decided, so a
    superscript raised `ValueError` from `int()` and `٣` / `𝟗` were numbers (V2, V3, ruled as
    Node)."""
    key = []
    for part in version.split("."):
        if part.isascii() and part.isdigit():
            key.append((0, int(part), ""))
        else:
            key.append((1, 0, part))
    return key


def vc_compare_keys(left, right, *_):
    """`compareKeys(left, right)`: the hand-written `compare_versions` after its two
    `_version_key` calls, unchanged: the shorter padded with `(0, 0, '')`, then -1, 0 or 1 by list
    order (kind, the exact int, the text by code point), in one comparison. The keys are copied, so
    the caller's lists are left as they were."""
    left, right = list(left), list(right)
    pad = (0, 0, "")
    while len(left) < len(right):
        left.append(pad)
    while len(right) < len(left):
        right.append(pad)
    if left == right:
        return 0
    return 1 if left > right else -1


# J97-2 (#316 G9): the update check's seams (`runtime-ts/src/updateseams.ts`, not compiled).
# The hand-written `bantamkit/updatecheck.py`'s own calls, with U1-U4 (J97-1) as the owner ruled
# them on 2026-12-10 (J97-L): NaN / Infinity unreadable (U1 as Node), one whitespace set (U2 as
# Node, U3 as Python), and no raise (U4): since #316 J103-A3 a record nested past `PARSE_JSON_DEPTH`
# is unreadable, decided by the generated `loadRecord` before this seam's parse.

#: `RECORD_KEY`: the record key this runtime reads (ruled, J57-5); Node reads `npm`.
UC_RECORD_KEY = "pypi"


def uc_read_record_text(path, *_):
    """`readRecordText(path)` -> `[found, text]`: the hand-written `load_record`'s read,
    `Path(path).read_text(encoding='utf-8-sig')`. Nothing there (`FileNotFoundError`,
    `NotADirectoryError`) is `[False, None]`; any other `OSError`, and a `ValueError`
    (`UnicodeDecodeError`, an embedded NUL), is `[True, None]`."""
    try:
        text = _pathlib.Path(path).read_text(encoding="utf-8-sig")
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


#: The whitespace both `str.strip()` and JS `trim()` strip (`bothStrip`): not U+001C-001F or
#: U+0085 (U2, as Node), not U+FEFF (U3, as Python).
_UC_BOTH_STRIP = (
    "\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
    "\u2028\u2029\u202f\u205f\u3000"
)


def uc_trim_text(text, *_):
    """`trimText(text)`: `text.strip(_UC_BOTH_STRIP)`. Until J97-L `str.strip()`, which also
    stripped U+001C-001F and U+0085 (U2)."""
    return text.strip(_UC_BOTH_STRIP)


def uc_fill(template, values, *_):
    """`fill(template, values)`: `template.format(**values)`, as the hand-written `decide`."""
    return template.format(**values)


def uc_update_command(*_):
    """`updateCommand()`: `bantamkit.updatecheck.update_command()` (this interpreter, absolute),
    read at call time, so a caller who rebinds it there is answered as the hand-written `decide`
    answered; outside the package, the same sentence."""
    try:
        from .. import updatecheck as module
    except ImportError:
        import sys as _sys

        return f'"{_sys.executable}" -m bantamkit.mcpserver --update'
    return module.update_command()


# J97-3 (#316 G9): the mcp report's seams (`runtime-ts/src/mcpreportseams.ts`, not compiled).
# Each is the hand-written `bantamkit/mcpreport.py` code it replaces, with M1-M4 and P1 as the
# owner ruled them on 2026-12-10 (J97-L): ASCII digits and a capture that stops at CR, U+2028 and
# U+2029 (M1, M3 as Node), a line past the parser's limit counted (M2 as Node), the integers the
# host wrote (M4) and the tuple key (P1) as Python, and a float window printed as Node prints it.

_MR_TS = _re.compile(
    r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})\.([0-9]{3})Z$"
)
#: JavaScript's `.`: anything but LF, CR, U+2028 and U+2029 (M3).
_MR_ANY = "[^\n\r\u2028\u2029]"
_MR_CALL_START = _re.compile(rf"^Calling MCP tool: ({_MR_ANY}+)$")
_MR_CALL_OK = _re.compile(rf"^Tool '({_MR_ANY}+)' completed successfully in ([0-9]+)ms$")
_MR_CALL_FAIL = _re.compile(rf"^Tool '({_MR_ANY}+)' failed after ([0-9]+)s:")
_MR_ERROR_TOOL = _re.compile(r"^Error executing tool ([a-z0-9_]{1,64}):")


def mr_read_log_text(path, *_):
    """`readLogText(path)`: the hand-written scans' read, `Path(path).read_text(encoding="utf-8",
    errors="replace")` (universal newlines, one U+FFFD per undecodable subpart); `None` where it
    raises `OSError`, which the scans skipped. Anything else raises out of the scan as it did."""
    try:
        return _pathlib.Path(path).read_text(encoding="utf-8", errors="replace")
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


def mr_call_arm(message, *_):
    """`callArm(message)`: the hand-written `parse_host_line`'s three call patterns in order (`re`,
    ASCII digits and JavaScript's `.` since J97-L: M1, M3 ruled as Node), the raw tool capture and
    `int()` of the number: `["call-start", tool, None]`, `["call-ok", tool, ms]`,
    `["call-fail", tool, s * 1000]`, or `None`."""
    hit = _MR_CALL_START.match(message)
    if hit is not None:
        return ["call-start", hit.group(1), None]
    hit = _MR_CALL_OK.match(message)
    if hit is not None:
        return ["call-ok", hit.group(1), int(hit.group(2))]
    hit = _MR_CALL_FAIL.match(message)
    if hit is not None:
        return ["call-fail", hit.group(1), int(hit.group(2)) * 1000]
    return None


def mr_error_tool(error, *_):
    """`errorTool(error)`: the hand-written `parse_host_line`'s `_ERROR_TOOL.match(error)`, its group
    or `None`."""
    hit = _MR_ERROR_TOOL.match(error)
    return hit.group(1) if hit else None


def mr_sorted_by(items, key, *_):
    """`sortedBy(items, key)`: `sorted(items, key=key)`, the order the hand-written module sorted
    by: each key a list of numbers and strings compared by Python's rules (numbers by value,
    exactly; strings by code point), stable."""
    return sorted(items, key=key)


def mr_p50(values, *_):
    """`p50(values)`: the hand-written `_p50`, `sorted(values)[(len(values) - 1) // 2]` (M4:
    Python's integers, exact past 2^53)."""
    ordered = sorted(values)
    return ordered[(len(ordered) - 1) // 2]


def mr_duration_text(values, *_):
    """`durationText(values)`: the hand-written `render`'s `f"min={min(v)} p50={_p50(v)}
    max={max(v)}"` over Python's integers (M4)."""
    return f"min={min(values)} p50={mr_p50(values)} max={max(values)}"


def mr_pair_key(a, b, *_):
    """`pairKey(a, b)`: the tuple `(a, b)` the hand-written module keyed its queues and buckets by
    (P1: Node's NUL-joined string merges two pairs whose parts hold a NUL)."""
    return (a, b)


def mr_number_text(n, *_):
    """`numberText(n)`: `f"{n}"`, as the hand-written `render` printed the window and durations,
    but a `float` as JavaScript prints a number (`250.0` is `250`; ruled as Node 2026-12-10)."""
    if type(n) is float:
        return _js_str(n)
    return f"{n}"


def mr_host_platform(*_):
    """`hostPlatform()`: `sys.platform`, the hand-written default."""
    import sys as _sys

    return _sys.platform



# J97-4 (#316 G9): hostinstall's seams (`runtime-ts/src/hostinstallseams.ts`, not compiled).
# Python is the reference: each is the hand-written `bantamkit/hostinstall.py` code, which the shim
# keeps, read from that module at call time, so a name a caller rebinds there is the one asked.
# D1-D5 and D7-D14 (J97-1) are unruled.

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


def hi_config_path(host, *_):
    """`configPath(host)`: the hand-written `host_config_path(host)`, as a `str`."""
    return str(_hostinstall().host_config_path(host))


def hi_settings_path(*_):
    """`settingsPath()`: the hand-written `claude_settings_path()`, as a `str`."""
    return str(_hostinstall().claude_settings_path())


def hi_read_config(path, member=_JS_UNDEFINED, within=_JS_UNDEFINED, *_):
    """`readConfig(path, member?, within?)`: the hand-written `_read_config(Path(path))` (D2-D5, D7,
    D11, D12 as the owner ruled them, J97-L), its dict tagged. Given the member the caller reads (and the key
    of it it reads), only that is tagged and every other value is held as read (`_hi_document`)."""
    module = _hostinstall()
    reader = module._read_config
    return _hi_document(module, reader, reader(_pathlib.Path(path)), member, within)


def _hi_held_dict(loaded, member, within=_JS_UNDEFINED, tag=None):
    tag = _tagged if tag is None else tag
    entries = {}
    for key, value in loaded.items():
        if key != member:
            entries[key] = {"t": "held", "v": value}
        elif type(within) is str and type(value) is dict:
            entries[key] = _hi_held_dict(value, within, _JS_UNDEFINED, tag)
        else:
            entries[key] = tag(value)
    held = _JsMap()
    held._entries = entries
    return {"t": "dict", "v": held}


def _hi_document(module, reader, loaded, member, within=_JS_UNDEFINED):
    # J97-P: the document as the generated module holds it. The generated hostinstall reads one
    # member of a host file (`hooks`, or the host's server key) and hands the whole document back
    # to `hi_write_config`; tagging every other member only to untag it again was most of a hooks
    # install's conversion cost. Those members are `{"t": "held", "v": <the value json.loads
    # read>}`: `_untagged` answers `v` itself, which is the value tag-then-untag rebuilt, and the
    # shim's `_untag` (a rebound `_read_hooks`) a copy of it, as it was handed one before.
    # Held only where the reader is the shim's own `_read_config` (`_READ_CONFIG`), whose answer is
    # what `json.loads` built: a rebound reader has its whole answer tagged, as before.
    # A rebound reader's answer may hold what no JSON text does (a `set`, a `tuple`, `bytes`): it
    # is tagged by the shim's `_tag`, which carries such a value as it is ("opaque"), and held the
    # same way, so the write hands it to `json.dumps` and the error is the one the hand-written
    # installer met (`Object of type set is not JSON serializable`, 885af931; restored by J97-L).
    if reader is not module._READ_CONFIG:
        def tag(value):
            return module._tag(value, {})
        if type(member) is not str or type(loaded) is not dict:
            return tag(loaded)
        return _hi_held_dict(loaded, member, within, tag)
    if type(member) is not str or type(loaded) is not dict:
        return _tagged(loaded)
    return _hi_held_dict(loaded, member, within)


def hi_write_config(path, data, *_):
    """`writeConfig(path, data)`: the hand-written `_write_config(Path(path), data)` over the value
    untagged (D8 and D13 as ruled, J97-L; D14 its own OS text); a member `readConfig` held is its value as read."""
    _hostinstall()._write_config(_pathlib.Path(path), _hi_untagged(data))
    return _JS_UNDEFINED


def _hi_untagged(value):
    # `_untagged`, but a `{"t": "held"}` value (`_hi_document`) is the value it holds. Held values
    # sit in the document's top-level dict and in its focused member's dict, nowhere deeper; every
    # other value is `_untagged`'s, and the keys are read as `_untagged_general` reads them.
    if type(value) is dict and value.get("t") == "dict" and type(value.get("v")) is _JsMap:
        return {key: _hi_member(item, True) for key, item in value["v"]}
    return _hi_plain(value)


def _hi_member(item, nested):
    if type(item) is dict:
        tag = item.get("t")
        if tag == "held":
            return item["v"]
        if nested and tag == "dict" and type(item.get("v")) is _JsMap:
            return {key: _hi_member(x, False) for key, x in item["v"]}
    return _hi_plain(item)


def _hi_plain(item):
    # `_untagged`, or where the value holds what the shim's `_tag` carried as it is (an "opaque"
    # value of a rebound reader's answer, `_hi_document`), the shim's `_untag`, which hands it on.
    try:
        return _untagged(item)
    except TypeError:
        return _hostinstall()._untag(item, {})


def hi_backup_target(path, *_):
    """`backupTarget(path)`: the hand-written `_backup_target(Path(path))`, as a `str`."""
    return str(_hostinstall()._backup_target(_pathlib.Path(path)))


def hi_backup(path, *_):
    """`backup(path)`: the hand-written `_backup(Path(path))` (`shutil.copy2`; D14), its name as a
    `str`, or `None`."""
    copied = _hostinstall()._backup(_pathlib.Path(path))
    return None if copied is None else str(copied)


def hi_path_exists(path, *_):
    """`pathExists(path)`: `stdlib312.path_exists(Path(path))`, the hand-written `_hook_plan`'s test
    (3.12 re-raises EACCES; the read refuses it first since J97-L, D11)."""
    return bool(_stdlib312().path_exists(_pathlib.Path(path)))


def hi_claude_add(command, args, *_):
    """`claudeAdd(command, args)`: the hand-written `_install_via_claude_cli(command, args)` (D10),
    and the report's `claude <argv[1:]>`."""
    argv = _hostinstall()._install_via_claude_cli(command, args)
    return f"claude {' '.join(argv[1:])}"


def hi_own_command(*_):
    """`ownCommand(options)`: the hand-written `this_command()` (the name tests patch), as
    `{command, args}`. Ruled per runtime; Node's options are its own."""
    command, extra = _hostinstall().this_command()
    return {"command": command, "args": extra}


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


def hi_quoted(text, *_):
    """`quoted(text)`: the text between single quotes, as JavaScript's template spells it (ruled
    as Node 2026-12-10, J97-L: an unknown host `it's` is `'it's'`; the hand-written `{host!r}`
    answered `"it's"`, and `'\\x00'` for a NUL). Only a string is quoted so: any other value is
    spelled as the hand-written `{host!r}` spelled it (J97-X, S7: `('a',)`, `b'cursor'`, `None`,
    `['cursor']`), where `String()` of a tuple, bytes, set or complex raised a ts2py `TypeError`."""
    if not isinstance(text, str):
        return repr(text)
    return f"'{_js_str(text)}'"


# JavaScript's `\s`: what `commandLine`'s `/\s+$/` takes off the end of the line.
_HI_JS_SPACE = (
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008"
    "\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)


def hi_command_line(command, args, *_):
    """`commandLine(command, args)`: the hand-written report line, trimmed at the end of what
    JavaScript's `\\s` matches (D15, ruled as Node 2026-12-10, J97-L: a trailing U+FEFF goes, a
    trailing U+001C-U+001F or U+0085 stays; `str.rstrip` until then)."""
    return f"  command: {command} {' '.join(args)}".rstrip(_HI_JS_SPACE)


def hi_no_servers(raw, *_):
    """`noServers(raw)`: never; a JSON `null` under the server key is refused as a value that is
    not an object (D1, ruled as Node 2026-12-10, J97-L: the hand-written `install` took it for no
    table, installed and took a backup)."""
    return False


def hi_keeps_entry(trimmed, *_):
    """`keepsEntry(trimmed)`: whether an entry is left once ours are taken out of it; a JSON `null`
    entry of the user's is kept (D9, ruled as Node 2026-12-10, J97-L: the hand-written
    `trimmed is not None` dropped it, the `None` it was read as)."""
    return trimmed is not None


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


def hi_probe_settings(path, member=_JS_UNDEFINED, *_):
    """`probeSettings(path, member?)`: the hand-written `has_bantamkit_hooks`' read, `_read_config(path)`
    tagged, `None` where it raised `InstallError`, `OSError`, `ValueError` or `RecursionError`. A
    `str` is the `Path` the retired adapter row made of it (the generated tiers pass one); behind
    the shim's `_Given` is the caller's own object, handed on as given, as the hand-written
    function took it."""
    module = _hostinstall()
    if type(path) is module._Given:
        target = path.given
    elif type(path) is str:
        target = _pathlib.Path(path)
    else:
        target = path
    try:
        reader = module._read_config
        return _hi_document(module, reader, reader(target), member)
    except (module.InstallError, OSError, ValueError, RecursionError):
        return None


def hi_kept_prefix(home=_JS_UNDEFINED, *_):
    """`keptPrefix(home?)`: Node-only (no Python kept install); `<home>/.bantamkit/mcp`."""
    return _os.path.join(homedir() if home is _JS_UNDEFINED else home, ".bantamkit", "mcp")


def hi_kept_cli(prefix=_JS_UNDEFINED, *_):
    """`keptCli(prefix?)`: Node-only; `<prefix>/node_modules/bantamkit-mcp/dist/cli.js`."""
    root = hi_kept_prefix() if prefix is _JS_UNDEFINED else prefix
    return _os.path.join(root, "node_modules", "bantamkit-mcp", "dist", "cli.js")


# J97-5 (#316 G9): selfupdate's seams (`runtime-ts/src/selfupdateseams.ts`, not compiled). Python
# is the reference: each Python half is the hand-written `bantamkit/selfupdate.py` code, read from
# that module (the shim keeps it) at call time, so a name a caller rebinds there is the one asked.

_SELFUPDATE = None


def _selfupdate():
    """`bantamkit.selfupdate`, the shim that holds the hand-written halves (looked up once)."""
    global _SELFUPDATE
    if _SELFUPDATE is None:
        try:
            from .. import selfupdate as module
        except ImportError:
            import bantamkit.selfupdate as module
        _SELFUPDATE = module
    return _SELFUPDATE


def su_refusal(message, *_):
    """`refusal(message)`: the hand-written `UpdateRefused(message)`, the class read by name."""
    return _selfupdate().UpdateRefused(message)


def su_fill(template, values, *_):
    """`fill(template, values)`: `template.format(**values)`, as the hand-written `update`."""
    return template.format(**values)


def su_article(word, *_):
    """`article(word)`: the hand-written `_article(word)`."""
    return _selfupdate()._article(word)


def su_route_template(shape, fallback, *_):
    """`routeTemplate(shape, fallback)`: `ROUTES.get(shape, fallback)` over the hand-written table."""
    return _selfupdate().ROUTES.get(shape, fallback)


def su_route_text(route, origin, installed, latest, *_):
    """`routeText(route, origin, installed, latest, command)`: the hand-written `route.format(...)`
    with `source`, `distribution`, `latest`, `article` and `shape`; the command is not asked."""
    module = _selfupdate()
    return route.format(
        source=origin.source,
        distribution=module.DISTRIBUTION,
        latest=latest,
        article=module._article(origin.shape),
        shape=origin.shape,
    )


def su_origin_shape(origin, *_):
    """`originShape(origin)`: `origin.shape`."""
    return origin.shape


def su_parse_index_text(text, *_):
    """`parseIndexText(text)` -> `[parsed, value]`: `stdlib312.json_loads(text)`, `[False, None]`
    where it raises `ValueError`; anything else raises as it did."""
    try:
        return [True, _selfupdate()._stdlib312.json_loads(text)]
    except (ValueError, RecursionError):
        return [False, None]


def su_index_version(payload, *_):
    """`indexVersion(payload)`: the version at `install[0].metadata.version`, stripped of the
    whitespace both runtimes strip (`uc_trim_text`; `str.strip()` until J97-L, U2 / U3), or `''`."""
    version = ""
    if isinstance(payload, dict):
        install = payload.get("install")
        first = install[0] if isinstance(install, list) and install else None
        meta = first.get("metadata") if isinstance(first, dict) else None
        if isinstance(meta, dict) and isinstance(meta.get("version"), str):
            version = uc_trim_text(meta["version"])
    return version


def su_record_update(latest, *_):
    """`recordUpdate(latest)`: the hand-written `record_update(latest)`."""
    return _selfupdate().record_update(latest)


def su_render_command(command, *_):
    """`renderCommand(command)`: `shlex.join(command)`."""
    return _selfupdate().shlex.join(command)


def su_printed_or_null(output, *_):
    """`printedOrNull(output)`: `output` stripped of the whitespace both runtimes strip
    (`uc_trim_text`; `str.strip()` until J97-L, U2 / U3), or `None` where that is empty."""
    return uc_trim_text(output) or None


def su_exited_non_zero(code, *_):
    """`exitedNonZero(code)`: `code != 0`."""
    return code != 0


def su_join_lines(lines, *_):
    """`joinLines(lines)`: `"\\n".join(lines)`."""
    return "\n".join(lines)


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
        raise TypeError("ts2py: rawDecode of anything but a string is outside the subset")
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

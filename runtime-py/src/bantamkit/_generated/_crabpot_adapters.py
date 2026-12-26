# crabpot adapters: hand-written Python for the imports and Node globals crabpot does not compile.
# Every name here is declared in tools/crabpot-bantamkit/crabpot.toml with the reason it is faithful,
# and RULES.md (Adapters) records how each was measured. Nothing else may be imported this way.
# Shipped form (J90-P2): comments are in crabpot's python/crabpot/ and tools/crabpot-bantamkit/.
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
import unicodedata as _unicodedata
import zlib as _zlib

from crabpot_runtime import (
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

_STDLIB312 = None


class _LiveLibrary:

    path_exists = staticmethod(lambda path: _pathlib.Path(path).exists())
    path_is_dir = staticmethod(lambda path: _pathlib.Path(path).is_dir())
    path_is_file = staticmethod(lambda path: _pathlib.Path(path).is_file())
    path_resolve = staticmethod(lambda path, strict=False: _pathlib.Path(path).resolve(strict))
    path_suffix = staticmethod(lambda path: _pathlib.PurePath(path).suffix)
    win_is_absolute = staticmethod(lambda path: _pathlib.PureWindowsPath(path).is_absolute())
    json_loads = staticmethod(_json.loads)
    pin_datetime_error = staticmethod(lambda error: error)


def _stdlib312_by_path():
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
    "read_sync",
    "readdir_sync",
    "rename_sync",
    "rm_sync",
    "rmdir_sync",
    "spawn_retention_child",
    "hook_message",
    "process_cwd",
    "unlink_sync",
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
    return repr(float(_js_num(x)))


def py_strip(s):
    return s.strip()


def py_strip_chars(s, chars, *_):
    return s.strip(chars)


def py_rstrip_chars(s, chars, *_):
    return s.rstrip(chars)


class TextDecoder(_JsObject):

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




def py_repr(s):
    if not isinstance(s, str):
        raise TypeError("crabpot: pyRepr of anything but a string is outside the subset")
    return repr(s) if _UCD_15 else _ucd15_repr(repr(s))


def cmp_codepoint(a, b, *_):
    if not (isinstance(a, str) and isinstance(b, str)):
        raise TypeError("crabpot: cmpCodepoint of anything but two strings is outside the subset")
    for x, y in zip(a, b, strict=False):
        if x != y:
            return -1 if x < y else 1
    return len(a) - len(b)


cmp_codepoint._js_codepoint_order = True


def process_env(name):
    if not isinstance(name, str):
        raise TypeError("crabpot: process.env read by anything but a string is outside the subset")
    return _os.environ.get(name, _JS_UNDEFINED)


def packaged_assets_dir(*_):
    return str(_pathlib.Path(__file__).parent.parent / "assets")


def repo_assets_dir(*_):
    here = _pathlib.Path(__file__).parent.parent / "assets.py"
    return str(_stdlib312().path_resolve(here).parents[3] / "assets")


def exists_sync(path, *_):
    if path is None or path is _JS_UNDEFINED or isinstance(path, (bool, int, float)):
        return False
    if isinstance(path, str) and "\0" in path:
        return False
    return _os.path.exists(_node_path(path, "fs.existsSync"))


def read_file_sync(path, encoding=_JS_UNDEFINED, *_):
    if encoding is _JS_UNDEFINED:
        return read_file_bytes(path)
    if encoding not in ("utf8", "utf-8"):
        raise TypeError("crabpot: fs.readFileSync with an encoding but 'utf8' is outside the subset")
    with open(_node_path(path, "fs.readFileSync"), "rb") as handle:
        data = handle.read()
    return data.decode("utf-8", "replace")


_NO_WAIT = getattr(_os, "O_NONBLOCK", 0) | getattr(_os, "O_NOCTTY", 0)
_NO_FILE = (_errno.ENXIO, _errno.EOPNOTSUPP, _errno.ENOTSUP)


def _regular_opener(path, flags):
    try:
        fd = _os.open(path, flags | _NO_WAIT)
    except OSError as error:
        if error.errno in _NO_FILE:
            raise OSError(_errno.EINVAL, "Not a regular file", path) from None
        raise
    mode = _os.fstat(fd).st_mode
    if _stat.S_ISREG(mode) or _stat.S_ISDIR(mode):
        return fd
    _os.close(fd)
    raise OSError(_errno.EINVAL, "Not a regular file", path)


def read_regular(path, *_):
    with open(_node_path(path, "fs.openSync"), "rb", opener=_regular_opener) as handle:
        return handle.read()


def read_regular_text(path, *_):
    try:
        path = _store_path(path, "pyReadText")
        with open(path, encoding="utf-8", opener=_regular_opener) as handle:
            return handle.read()
    except UnicodeDecodeError as error:
        wrapped = PyUnicodeDecodeError(str(error))
        wrapped.python_error = error
        raise wrapped from None


def open_regular(path, *_):
    path = _node_path(path, "fs.openSync")
    return _regular_opener(path, _os.O_RDONLY | _BINARY | getattr(_os, "O_CLOEXEC", 0))


def _normalize_string(path, allow_above_root, separator, is_separator):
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
    segments = path.split("/")
    if "." not in segments and ".." not in segments:
        return "/".join(filter(None, segments))
    return _normalize_string(path, allow_above_root, "/", lambda c: c == "/")


def _posix_join(parts):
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
    for part in parts:
        if not isinstance(part, str):
            if part is _JS_UNDEFINED or part is None:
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




def _os_char(c):
    if _os.name == "nt" and 0xD800 <= ord(c) <= 0xDFFF:
        return "�"
    try:
        _os.fsencode(c)
    except UnicodeEncodeError:
        return "\ufffd"
    return c


def _node_path(path, what, arg="path"):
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

    _js_name = "Stats"
    _js_own = frozenset({"size", "mtimeMs", "ino", "isDirectory", "isFile", "isSymbolicLink"})
    _js_own_methods = frozenset({"isDirectory", "isFile", "isSymbolicLink"})

    def __init__(self, st, *_):
        ns = st.st_mtime_ns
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

    _js_name = "BigIntStats"
    _js_own = frozenset(
        {"size", "mtimeMs", "mtimeNs", "ino", "isDirectory", "isFile", "isSymbolicLink"}
    )

    def __init__(self, st, *_):
        ns = st.st_mtime_ns
        fields = self.__dict__
        fields["_js_st"] = st
        fields["size"] = _JsBigInt(st.st_size)
        fields["mtimeNs"] = _JsBigInt(ns)
        fields["mtimeMs"] = _JsBigInt(ns // 1_000_000)
        fields["ino"] = _JsBigInt(st.st_ino)


class _NtStats(Stats):

    def isDirectory(self, *_):
        return False

    def isFile(self, *_):
        return False

    def isSymbolicLink(self, *_):
        return True


class _NtBigIntStats(BigIntStats):

    isDirectory = _NtStats.isDirectory
    isFile = _NtStats.isFile
    isSymbolicLink = _NtStats.isSymbolicLink


def stat_sync(path, *rest):
    bigint = False
    if rest:
        options = rest[0]
        only = len(rest) == 1 and isinstance(options, dict) and len(options) == 1
        if not (only and "bigint" in options):
            raise TypeError("crabpot: fs.statSync options other than bigint are outside the subset")
        bigint = _js_truthy(options["bigint"])
    st = _os.stat(_node_path(path, "fs.statSync"))
    return BigIntStats(st) if bigint else Stats(st)


def lstat_sync(path, *rest):
    bigint = False
    if rest:
        options = rest[0]
        only = len(rest) == 1 and isinstance(options, dict) and len(options) == 1
        if not (only and "bigint" in options):
            raise TypeError("crabpot: fs.lstatSync options other than bigint are outside the subset")
        bigint = _js_truthy(options["bigint"])
    p = _node_path(path, "fs.lstatSync")
    st = _os.lstat(p)
    if _os.name == "nt" and getattr(st, "st_file_attributes", 0) & _FILE_ATTRIBUTE_REPARSE_POINT:
        point = _nt_reparse_point(p)
        target = None if point is None else _nt_readlink_data(*point)
        if target is None:
            st = _os.stat(p)
            return BigIntStats(st) if bigint else Stats(st)
        link = _NtBigIntStats(st) if bigint else _NtStats(st)
        if point[0] == _IO_REPARSE_TAG_LX_SYMLINK:
            size = len(bytes(point[1]))
        else:
            size = len(target.encode("utf-8", "surrogatepass"))
        link.__dict__["size"] = _JsBigInt(size) if bigint else size
        return link
    return BigIntStats(st) if bigint else Stats(st)


def stat_stamp(path, *_):
    st = _os.stat(_node_path(path, "fs.statSync"))
    return f"{st.st_mtime_ns}:{st.st_size}:{st.st_ino}"


def stat_mtime_ns(path, *_):
    return str(_os.stat(_node_path(path, "fs.statSync")).st_mtime_ns)


def stat_file(path, *_):
    st = _os.stat(_node_path(path, "fs.statSync"))
    return [str(st.st_mtime_ns), _js_num(st.st_size), _stat.S_ISREG(st.st_mode)]


def fstat_sync(fd, *rest):
    if rest or isinstance(fd, bool) or not isinstance(fd, int):
        raise TypeError("crabpot: fs.fstatSync of anything but a descriptor is outside the subset")
    return Stats(_os.fstat(fd))


def readdir_sync(path, *rest):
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
    names = _os.listdir(path)
    if "".join(names).isascii():
        return names
    if _os.name == "nt":
        return [
            "".join("\ufffd" if 0xD800 <= ord(c) <= 0xDFFF else c for c in name)
            for name in _os.listdir(path)
        ]
    return [name.decode("utf-8", "replace") for name in _os.listdir(_os.fsencode(path))]


def mkdir_sync(path, options=_JS_UNDEFINED, *_):
    if options is _JS_UNDEFINED:
        _os.mkdir(_node_path(path, "fs.mkdirSync"), 0o777)
        return _JS_UNDEFINED
    recursive = isinstance(options, dict) and set(options) == {"recursive"}
    if not (recursive and options["recursive"] is True):
        raise TypeError("crabpot: fs.mkdirSync without {recursive: true} is outside the subset")
    _os.makedirs(_node_path(path, "fs.mkdirSync"), exist_ok=True)
    return _JS_UNDEFINED


_RENAME_WAITS = (0.005, 0.01, 0.02, 0.04, 0.075, 0.125, 0.2, 0.25, 0.275)
_RENAME_BUSY = (_errno.EPERM, _errno.EACCES, _errno.EBUSY)


def _replace(old, new):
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
    _replace(
        _node_path(old, "fs.renameSync", "oldPath"), _node_path(new, "fs.renameSync", "newPath")
    )
    return _JS_UNDEFINED


_IO_REPARSE_TAG_NAME_SURROGATE = 0x20000000


def _nt_link(st):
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
    return (
        len(w) >= 6
        and w[:4] == "\\??\\"
        and ("A" <= w[4] <= "Z" or "a" <= w[4] <= "z")
        and w[5] == ":"
        and (len(w) == 6 or w[6] == "\\")
    )


def _nt_readlink_data(tag, data):
    if tag == _IO_REPARSE_TAG_SYMLINK:
        w = data
        if len(w) >= 4 and w[:4] == "\\??\\":
            if _nt_drive_form(w):
                w = w[4:]
            elif len(w) >= 8 and w[4:7].upper() == "UNC" and w[7] == "\\":
                w = "\\" + w[7:]
        return w
    if tag == _IO_REPARSE_TAG_LX_SYMLINK:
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
    point = _nt_reparse_point(path)
    return None if point is None else _nt_readlink_data(*point)


def _remove_all(path):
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
_BINARY = getattr(_os, "O_BINARY", 0)


def open_sync(path, flags="r", mode=_JS_UNDEFINED, *rest):
    if mode is _JS_UNDEFINED:
        mode = 0o666
    if rest or flags not in _OPEN_FLAGS or isinstance(mode, bool) or not isinstance(mode, int):
        raise TypeError(
            f"crabpot: fs.openSync with flags {flags!r} or that mode is outside the subset"
        )
    return _os.open(_node_path(path, "fs.openSync"), _OPEN_FLAGS[flags] | _BINARY, mode)


def open_in_place(file, *_):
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
    if isinstance(fd, bool) or not isinstance(fd, int):
        raise TypeError("crabpot: fs.fsyncSync of anything but a descriptor is outside the subset")
    _uv_fsync(fd)
    return _JS_UNDEFINED


def close_sync(fd, *_):
    if isinstance(fd, bool) or not isinstance(fd, int):
        raise TypeError("crabpot: fs.closeSync of anything but a descriptor is outside the subset")
    _os.close(fd)
    return _JS_UNDEFINED


def write_sync(fd, data, *rest):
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
    with open(_node_path(path, "fs.readFileSync"), "rb") as handle:
        return handle.read()


def _posix_dirname(path):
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
    if not isinstance(path, str):
        raise TypeError("crabpot: path.dirname of anything but a string is outside the subset")
    return _win32_dirname(path) if _os.name == "nt" else _posix_dirname(path)


def path_basename(path, *rest):
    if rest or not isinstance(path, str):
        raise TypeError("crabpot: path.basename of anything but one string is outside the subset")
    return _win32_basename(path) if _os.name == "nt" else _posix_basename(path)


def _zlib_error(message, code):
    error = _JsError(message)
    error.code = code
    return error


def gzip_sync(data, *rest):
    if rest or not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("crabpot: zlib.gzipSync of anything but a buffer is outside the subset")
    return _gzip.compress(bytes(data), mtime=0)


def gunzip_sync(data, options=_JS_UNDEFINED, *rest):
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
    return _inflate(data, options, rest, 15)


def inflate_raw_sync(data, options=_JS_UNDEFINED, *rest):
    return _inflate(data, options, rest, -15)


def random_bytes(size, *rest):
    if rest or isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise TypeError("crabpot: crypto.randomBytes of anything but a count is outside the subset")
    return _os.urandom(size)


def buffer_from(value, encoding=_JS_UNDEFINED, *_):
    if encoding is _JS_UNDEFINED and isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value)
    if encoding is _JS_UNDEFINED and type(value).__name__ == "_JsBinUint8Array":
        return bytes(value._js_view)
    if encoding == "latin1" and isinstance(value, str):
        if value.isascii() or max(value) <= "\xff":
            return value.encode("latin-1")
        return bytes(ord(unit) & 0xFF for unit in _js_code_units(value))
    if encoding == "hex" and isinstance(value, str):
        try:
            data = bytes.fromhex(value)
        except ValueError:
            data = b""
        if 2 * len(data) != len(value):
            raise TypeError("crabpot: Buffer.from of a string that is not hex pairs is outside the subset")
        return data
    if not isinstance(value, str) or encoding not in (_JS_UNDEFINED, "utf8", "utf-8"):
        raise TypeError("crabpot: Buffer.from of anything but a string as utf8 is outside the subset")
    try:
        return value.encode("utf-8")
    except UnicodeEncodeError:
        pass
    value = "".join("\ufffd" if 0xD800 <= ord(c) <= 0xDFFF else c for c in value)
    return value.encode("utf-8")


def buffer_concat(items, *rest):
    buffers = isinstance(items, list) and all(
        isinstance(b, (bytes, bytearray, memoryview)) for b in items
    )
    if rest or not buffers:
        raise TypeError(
            "crabpot: Buffer.concat of anything but a list of buffers is outside the subset"
        )
    return b"".join(items)


def buffer_alloc(size, *rest):
    if rest or isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise TypeError("crabpot: Buffer.alloc of anything but a count is outside the subset")
    return bytearray(size)


def buffer_alloc_unsafe(size, *rest):
    if rest or isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise TypeError("crabpot: Buffer.allocUnsafe of anything but a count is outside the subset")
    return bytearray(size)


def process_env_all():
    return dict(_os.environ)


def process_pid():
    return _os.getpid()




def py_exists(path):
    return _stdlib312().path_exists(_pathlib.Path(path))


def py_is_dir(path):
    return _stdlib312().path_is_dir(_pathlib.Path(path))


@_functools.lru_cache(maxsize=8192)
def _pure_join(parts):
    return str(_pathlib.PurePath(*parts))


def py_join(*parts):
    if all(type(p) is str for p in parts):
        return _pure_join(parts)
    return str(_pathlib.PurePath(*parts))


def py_parent(path):
    return str(_pathlib.PurePath(path).parent)


def py_name(path):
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
    return _OSERROR_SUBCLASS.get(code, "OSError") if isinstance(code, str) else "OSError"


PyOSError = OSError


def bantamkit_dir_for(path):
    from ..memory.store import bantamkit_dir_for as _for

    found = _for(_pathlib.Path(path))
    return None if found is None else str(found)


def ensure_bantamkit_gitignore(directory, created, *_):
    from ..memory.store import ensure_bantamkit_gitignore as _ensure

    _ensure(_pathlib.Path(directory), created=bool(created))
    return _JS_UNDEFINED




py_round_float9 = _js_py_round_float9


def py_log(x, *_):
    return _math.log(_js_num(x))


def py_log1p(x, *_):
    return _math.log1p(_js_num(x))


def py_pow(x, y, *_):
    base = float(_js_num(x))
    if base < 0:
        raise TypeError("crabpot: pyPow of a negative base is outside the subset")
    try:
        return base ** float(_js_num(y))
    except OverflowError:
        return _math.inf


def py_nfkc_lower(text, *_):
    return str.lower(_unicodedata.normalize("NFKC", text))


def py_wordchar(ch, *_):
    return _unicodedata.category(ch)[0] in "LNM"


def py_mark(ch, *_):
    return _unicodedata.category(ch) in ("Mn", "Mc")


def _os_text(text):
    if text.isascii():
        return text
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        return "".join(_os_char(c) if 0xD800 <= ord(c) <= 0xDFFF else c for c in text)
    return text


def py_realpath(path, *_):
    if not isinstance(path, str):
        raise TypeError("crabpot: pyRealpath of anything but a string path is outside the subset")
    return _os.path.realpath(_os_text(path))


_HASHES = {"sha256": _hashlib.sha256, "sha1": _hashlib.sha1}


class Hash(_JsObject):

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
            self._live().update(data)
            return self
        if isinstance(data, str) and encoding == "latin1":
            self._live().update(_latin1(data))
            return self
        if not isinstance(data, str) or encoding not in (_JS_UNDEFINED, "utf8", "utf-8"):
            raise TypeError(
                "crabpot: hash.update of anything but a string ('utf8', the default, or 'latin1')"
                " or a Buffer is outside the subset"
            )
        self._live().update(_hash_bytes(data))
        return self

    def digest(self, encoding=_JS_UNDEFINED, *_):
        if encoding != "hex":
            raise TypeError("crabpot: hash.digest of anything but 'hex' is outside the subset")
        out = self._live().hexdigest()
        object.__setattr__(self, "_js_hash", None)
        return out


def _latin1(text):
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
    try:
        return text.encode("utf-8")
    except UnicodeEncodeError:
        return _os_text(text).encode("utf-8", "surrogateescape")


def hash_hex(algorithm, data):
    if type(data) is str:
        return _HASHES[algorithm](_hash_bytes(data)).hexdigest()
    return Hash(algorithm).update(data, "utf8").digest("hex")


def py_path_sha256(path, *_):
    if not isinstance(path, str):
        raise TypeError("crabpot: pyPathSha256 of anything but a string path is outside the subset")
    return _hashlib.sha256(_hash_bytes(path)).hexdigest()


def hash_hex_int(algorithm, data, digits):
    if type(data) is str:
        digest = _HASHES[algorithm](_hash_bytes(data))
        if digits & 1:
            return int(digest.hexdigest()[:digits], 16)
        return int.from_bytes(digest.digest()[: digits >> 1], "big")
    return int(hash_hex(algorithm, data)[:digits], 16)


def create_hash(algorithm, *_):
    return Hash(algorithm)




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

    _js_name = "ZipNameNotUtf8"
    _js_own = frozenset({"raw", "message", "name"})
    _js_own_methods = frozenset()
    name = "ZipNameNotUtf8"

    def __init__(self, raw=_JS_UNDEFINED, *_):
        _JsError.__init__(self, f"a member name flagged UTF-8 is not UTF-8: {bytes(raw)!r}")
        self.raw = bytes(raw)


DocZipNameNotUtf8.__name__ = "ZipNameNotUtf8"


def _doc_zip_file(source):
    try:
        return _zipfile.ZipFile(source)
    except UnicodeDecodeError as error:
        raise DocZipNameNotUtf8(error.object) from None


DocXmlElement = _ET.Element


_DOC_RUN_ON = 1 << 24


class _DocCounted:

    def __init__(self, inner, cap):
        self.inner, self.cap, self.made = inner, cap, 0

    def decompress(self, data, *most):
        if not most and hasattr(self.inner, "needs_input"):
            most = (self.cap + 1 - self.made,)
        out = self.inner.decompress(data, *most)
        self.made += len(out)
        return out

    def flush(self, *most):
        out = self.inner.flush(*most)
        self.made += len(out)
        return out

    def __getattr__(self, name):
        return getattr(self.inner, name)


def _doc_refuse_overrun(member, counted, name, declared):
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
    info = zf.getinfo(name)
    cap = max(info.file_size, _DOC_RUN_ON)
    with zf.open(info) as member:
        inner = getattr(member, "_decompressor", None)
        if inner is None:
            return member.read()
        counted = member._decompressor = _DocCounted(inner, cap)
        try:
            data = member.read(cap)
        except _zipfile.BadZipFile:
            _doc_refuse_overrun(member, counted, name, info.file_size)
            raise
        _doc_refuse_overrun(member, counted, name, info.file_size)
        return data


class DocZipReader(_JsObject):

    _js_name = "ZipReader"
    _js_own = frozenset({"namelist", "infolist", "has", "declaredSize", "read", "close", "methodOf"})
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

    def methodOf(self, name, error, *_):
        if not isinstance(error, NotImplementedError):
            return _JS_UNDEFINED
        said = str(error)
        if said.endswith(("(flag bit 5)", "(flag bit 6)")):
            return said
        return f"compression method {self._zf.getinfo(name).compress_type}"

    def close(self, *_):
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
                    plain = _re.sub(r"""(\*\s*=\s*"?)[^'";\s]*'""", r"\1x-unknown'", value)
                    parsed = super().header_fetch_parse(name, plain)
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
        raise IndexError(str(error)) from None
    return out


def doc_parsed_rows(markup, tags, *_):
    return _docread_module()._parsed_rows(markup, tags)


def doc_unescape(text, *_):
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


_DOC_XML_DECL = _re.compile(
    rb"<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*([\"'])[A-Za-z0-9._-]*\1"
    rb"(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*([\"'])([A-Za-z][A-Za-z0-9._-]*)\2)?"
    rb"(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*([\"'])(?:yes|no)\4)?[ \t\r\n]*\?>"
)
_DOC_WINDOWS_874_LABELS = frozenset({"windows-874", "dos-874", "iso885911"})


def _doc_second_codec(codec):

    def read(pair):
        return pair.decode(codec), 2

    return read


def _doc_euro_byte(pair):
    return ("\u20ac", 1) if pair[0] == 0x80 else None


def _doc_vendor_rows(pair):
    if min(pair) < 0xA1 or max(pair) > 0xFE:
        return None
    row, cell = pair[0] - 0xA1, pair[1] - 0xA1
    high = (row >> 1) + (0x81 if row < 62 else 0xC1)
    low = cell + 0x9F if row % 2 else cell + (0x40 if cell < 63 else 0x41)
    return bytes((high, low)).decode("cp932"), 2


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


_DOC_EXPAT_NAMES = frozenset({"utf-8", "us-ascii", "iso-8859-1", "utf-16", "utf-16le", "utf-16be"})


def _doc_xml_as_port_reads(data):
    body = data[3:] if data[:3] == b"\xef\xbb\xbf" else data
    if body[:2] in (b"\xff\xfe", b"\xfe\xff", b"<\x00", b"\x00<"):
        return None
    if not body.startswith(b"<?xml"):
        return None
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
        try:
            if _codecs.lookup(declared).name == _codecs.lookup(module).name:
                return None
        except LookupError:
            pass
        text = _codecs.charmap_decode(body, "strict", table)[0]
        if "\ufffd" in text:
            raise UnicodeDecodeError(module, body, 0, 1, "no character for this byte")
        return text
    except UnicodeDecodeError:
        raise DocXmlParseError("not well-formed (invalid token)") from None


@_functools.cache
def _doc_expat_table(module):
    from .charsets import SINGLE_BYTE_TABLES, XML_EXPAT_CODECS

    if module is None or module not in XML_EXPAT_CODECS:
        return None
    row = SINGLE_BYTE_TABLES[module]
    return (row.get("low") or "".join(map(chr, range(128)))) + row["high"]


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
    return _ET.fromstring(_doc_xml_any_version(data if text is None else text))


def doc_count_bytes(data, piece, *_):
    return bytes(data).count(piece.encode("latin-1"))


def doc_norm_join(base, target, *_):
    import posixpath

    return posixpath.normpath(posixpath.join(base, target))


def _node_posix_normalize_string(path, allow_above_root):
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
    joined = "/".join(part for part in parts if part)
    return "." if joined == "" else _node_posix_normalize(joined)


def doc_rels_member_of(member, *_):
    return _node_posix_join(
        _node_posix_dirname(member), "_rels", _node_posix_basename(member) + ".rels"
    )


def doc_posix_dirname(member, *_):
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
    try:
        import lzma
    except ImportError:
        return (_zipfile.BadZipFile, _zlib.error)
    return (_zipfile.BadZipFile, _zlib.error, lzma.LZMAError)


def doc_is_damaged_member(error, *_):
    broken_bzip2 = type(error) is OSError and str(error) == "Invalid data stream"
    return broken_bzip2 or isinstance(error, _doc_damaged_classes())


def doc_is_mime_header_unparsable(error, *_):
    return isinstance(error, IndexError)


def doc_is_unreadable_optional(error, *_):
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
    docread = _docread_module()
    if kind in ("doc", "rtf"):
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
    from . import docpdf as arm
    from . import pdflex

    try:
        with open(py_join(path), "rb") as handle:
            raw = handle.read()
        return arm.pdf_parts(raw)
    except pdflex.PdfLexError as error:
        return arm.pdf_refused(error.message)
    except _JsRangeError as error:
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
        value = _parse_json_depth()
    else:
        value = None
    if value is not None:
        globals()[name] = value
        return value
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


class CountsView(_JsObject):

    _js_name = "CountsView"
    _js_own = frozenset({"scan"})
    _js_own_methods = frozenset({"scan"})

    def __init__(self, *_):
        raise TypeError("crabpot: a CountsView is never built in Python")

    def scan(self, *_):  # pragma: no cover - never constructed
        raise TypeError("crabpot: a CountsView is never built in Python")


# ---------------------------------------------------------------- J89-4a (#316 G3 U2): store


def homedir(*_):
    return str(_pathlib.Path.home())


_UCD_15 = _unicodedata.unidata_version == "15.0.0"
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
    if _UCD_15 or (text.isascii() and "\\" not in text):
        return text
    return _REPR_CHAR.sub(lambda found: _ucd15_repr_char(found[0]), text)


@_functools.cache
def _ucd15_class(digits):
    from .unicodetables import DIGITS, LETTERS, NUMBERS

    flat = list(DIGITS) if digits else [*LETTERS, *NUMBERS, 0x5F, 0x5F]
    pairs = zip(flat[::2], flat[1::2], strict=True)
    return "(?-i:[" + "".join(f"\\U{int(a):08x}-\\U{int(b):08x}" for a, b in pairs) + "])"


@_functools.cache
def _ucd15_compiled(pattern, flags, table):
    if not table:
        return _re.compile(pattern.replace(r"\<", r"\b").replace(r"\>", r"\b"), flags)
    word = _ucd15_class(False)
    pattern = pattern.replace(r"\<", f"(?<!{word})").replace(r"\>", f"(?!{word})")
    return _re.compile(pattern.replace(r"\d", _ucd15_class(True)), flags)


def _ucd15(pattern, text, flags=0):
    return _ucd15_compiled(pattern, flags, not (_UCD_15 or text.isascii()))


_WORD_SEARCH = {}


def py_search_word(alternatives, text, *_):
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
    if not isinstance(value, str) or encoding not in (_JS_UNDEFINED, "utf8", "utf-8"):
        raise TypeError(
            "crabpot: Buffer.byteLength of anything but a string as utf8 is outside the subset"
        )
    if value.isascii():
        return len(value)
    return len(value.encode("utf-8", "surrogatepass"))


class _JsReadMap(_JsMap):

    __slots__ = ()

    def __init__(self, data):
        object.__setattr__(self, "_entries", data)
        object.__setattr__(self, "_keys", None)

    def set(self, key, value):
        raise TypeError("crabpot: writing a Map an index adapter answered is outside the subset")

    def delete(self, key):
        raise TypeError("crabpot: writing a Map an index adapter answered is outside the subset")


def _factcodec():
    try:
        from ..memory import factcodec as codec
    except ImportError:
        return None
    return codec


def skip_well_formed(text, replace, *_):
    if type(text) is str:
        try:
            text.encode("utf-8")
        except UnicodeEncodeError:
            pass
        else:
            return text
    return replace(text)


def store_fact_text(fact, write, *_):
    codec = _factcodec()
    if codec is None:
        return write(fact)
    return codec.held_fact_text(fact)


def store_frontmatter(front, read, *_):
    codec = _factcodec()
    if codec is None:
        return read(front)
    return codec.held_frontmatter(front)


def as_py_os_error(error, fallback_path=_JS_UNDEFINED, fallback_dest=_JS_UNDEFINED, *_):
    if not isinstance(error, OSError):
        raise error
    if error.filename is None and isinstance(fallback_path, str):
        error.filename = fallback_path
        if error.filename2 is None and isinstance(fallback_dest, str):
            error.filename2 = fallback_dest
    return error


def matches_md(name, *_):
    return _fnmatch.fnmatch(name, "*.md")


def _js_inspect_str(text):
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
    inspected = _js_inspect_str(value)
    units = inspected.encode("utf-16-le", "surrogatepass")
    if len(units) > 256:
        return units[:256].decode("utf-16-le", "surrogatepass") + "..."
    return inspected


def _store_path(path, what):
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
    if not isinstance(path, str):
        raise TypeError("crabpot: pyLexists of anything but a string path is outside the subset")
    return None if "\0" in path else _os_text(path)


def py_lexists(path, *_):
    path = _lexists_path(path)
    return False if path is None else _os.path.lexists(path)


def py_mkdir_parents(path, *_):
    _pathlib.Path(_store_path(path, "pyMkdirParents")).mkdir(parents=True, exist_ok=True)
    return _JS_UNDEFINED


def py_mtime_date(path, *_):
    mtime = _pathlib.Path(_store_path(path, "pyMtimeDate")).stat().st_mtime
    return _datetime.date.fromtimestamp(mtime).isoformat()  # noqa: DTZ012


def py_parents(path, *_):
    return [str(p) for p in _pathlib.PurePath(path).parents]


class PyUnicodeDecodeError(_JsError):

    _js_name = "PyUnicodeDecodeError"
    name = "UnicodeDecodeError"


def py_read_text(path, *_):
    try:
        path = _store_path(path, "pyReadText")
        if _pure_as_is(path):
            with _io.open(path, encoding="utf-8") as handle:  # noqa: UP020
                return handle.read()
        return _pathlib.Path(path).read_text(encoding="utf-8")
    except UnicodeDecodeError as error:
        wrapped = PyUnicodeDecodeError(str(error))
        wrapped.python_error = error
        raise wrapped from None


def _pure_as_is(path):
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
    _replace(_store_path(source, "pyReplace"), _store_path(target, "pyReplace"))
    return _JS_UNDEFINED


def py_scandir_names(directory, *_):
    with _os.scandir(_store_path(directory, "pyScandirNames")) as entries:
        return [entry.name for entry in entries]


def py_scandir_probe(directory, *_):
    with _os.scandir(_store_path(directory, "pyScandirProbe")):
        pass
    return _JS_UNDEFINED


def py_suffix(path, *_):
    return _stdlib312().path_suffix(path)


def py_unlink(path, *_):
    _pathlib.Path(_store_path(path, "pyUnlink")).unlink()
    return _JS_UNDEFINED


def py_write_text(path, text, *_):
    _pathlib.Path(_store_path(path, "pyWriteText")).write_text(text, encoding="utf-8", newline="\n")
    return _JS_UNDEFINED


def py_os_error_text(error, *_):
    if not isinstance(error, OSError):
        raise TypeError("crabpot: pyOSErrorText of anything but an OSError is outside the subset")
    return str(error)


def py_os_error_strerror(error, *_):
    if not isinstance(error, OSError):
        raise TypeError("crabpot: pyOSErrorStrerror of anything but an OSError is outside the subset")
    return str(error.strerror)


def sorted_path_names(names, *_):
    return sorted(names, key=_os.path.normcase)


def sorted_path_parts(paths, *_):
    normcase = _os.path.normcase
    return sorted(paths, key=lambda parts: [normcase(part) for part in parts])




class PyJSONDecodeError(_JsError):

    _js_name = "PyJSONDecodeError"
    name = "JSONDecodeError"


class _TaggedDict:
    pass


def _tagged_close(into, at):
    keys, values = into[at]
    held = _JsMap()
    held._entries = dict(zip(keys, values, strict=True))
    into[at] = {"t": "dict", "v": held}


class _NotFast(Exception):
    pass


def _tagged_fast(item):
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
    try:
        return _tagged_fast(value)
    except (_NotFast, RecursionError):
        return _tagged_general(value)


def _tagged_general(value):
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
    from .jsondepth import PARSE_JSON_DEPTH

    return PARSE_JSON_DEPTH

_JSON_NESTING = _re.compile(r'"(?:[^"\\]+|\\.)*"?|[\[\]{}]', _re.DOTALL)


def _json_too_deep(text):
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
    try:
        _stdlib312().json_loads(text[:cut])
    except _json.JSONDecodeError as error:
        return error.msg == "Expecting value" and error.pos == cut
    except RecursionError:
        return True
    return False


def parse_json(text, *_):
    if not isinstance(text, str):
        raise TypeError("crabpot: parseJson of anything but a string is outside the subset")
    return _tagged(_json_loads_bounded(text))


def _json_loads_bounded(text, **options):
    if _json_too_deep(text):
        raise _JsRangeError("Maximum call stack size exceeded")
    try:
        return _stdlib312().json_loads(text, **options)
    except RecursionError:
        raise _JsRangeError("Maximum call stack size exceeded") from None
    except ValueError as error:
        raise PyJSONDecodeError(str(error)) from None


def _json_tag(item):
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
    try:
        return _untagged_fast(value)
    except (_NotFast, RecursionError):
        return _untagged_general(value)


def _untagged_general(value):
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
    options = _json_dump_options(options)
    plain = _untagged(value)
    return _json.dumps(plain, **_json_dump_kwargs(options))


def dump_json_js(value, options=_JS_UNDEFINED, *_):
    try:
        plain = _js_lifted(value)
    except Exception:  # noqa: BLE001 - every refusal is the general path's to answer
        return dump_json(from_js(value), options)
    options = _json_dump_options(options)
    return _json.dumps(plain, **_json_dump_kwargs(options))


def _json_dump_options(options):
    if options is _JS_UNDEFINED:
        options = {}
    if not isinstance(options, dict) or not set(options) <= _DUMP_OPTIONS:
        raise TypeError("crabpot: dumpJson with those options is outside the subset")
    return options


def _json_dump_kwargs(options):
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
    if not isinstance(text, str):
        raise TypeError(
            "crabpot: encodeBasestringAscii of anything but a string is outside the subset"
        )
    return _json.encoder.encode_basestring_ascii(text)


def py_decode_utf8(data, *_):
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("crabpot: pyDecodeUtf8 of anything but a Buffer is outside the subset")
    try:
        return bytes(data).decode("utf-8")
    except UnicodeDecodeError as error:
        raise PyUnicodeDecodeError(str(error)) from None


def _node_utf8(text):
    try:
        return text.encode("utf-8")
    except UnicodeEncodeError:
        pass
    units = text.encode("utf-16-le", "surrogatepass")
    return units.decode("utf-16-le", "replace").encode("utf-8")


def write_file_sync(path, data, options=_JS_UNDEFINED, *rest):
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




def py_is_file(path, *_):
    return _stdlib312().path_is_file(_pathlib.Path(path))


class _PyResolveRuntimeError(_JsError, RuntimeError):

    _js_name = "RuntimeError"
    name = "RuntimeError"

    def __reduce__(self):
        return (RuntimeError, self.args)


_PyResolveRuntimeError.__module__ = "builtins"
_PyResolveRuntimeError.__name__ = _PyResolveRuntimeError.__qualname__ = "RuntimeError"


class _PyResolveValueError(_JsError, ValueError):

    _js_name = "ValueError"
    name = "ValueError"

    def __reduce__(self):
        return (ValueError, self.args)


_PyResolveValueError.__module__ = "builtins"
_PyResolveValueError.__name__ = _PyResolveValueError.__qualname__ = "ValueError"


class PyKeyError(_JsError, KeyError):

    _js_name = "PyKeyError"
    name = "KeyError"

    def __init__(self, key=_JS_UNDEFINED, *_):
        _JsError.__init__(self, repr(key))
        self.args = (key,)

    def __reduce__(self):
        return (KeyError, self.args)


PyKeyError.__module__ = "builtins"
PyKeyError.__name__ = PyKeyError.__qualname__ = "KeyError"


class PyTypeError(_JsError, TypeError):

    _js_name = "PyTypeError"
    name = "TypeError"

    def __reduce__(self):
        return (TypeError, self.args)


PyTypeError.__module__ = "builtins"
PyTypeError.__name__ = PyTypeError.__qualname__ = "TypeError"


def _posix_joinrealpath_node(path, rest, seen):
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
    resolved = _os.path.abspath(_posix_joinrealpath_node("", path, {})[0])
    try:
        _os.stat(_os_text(resolved))
    except OSError as e:
        if e.errno == _errno.ELOOP:
            raise RuntimeError(f"Symlink loop from {resolved!r}") from None
    return resolved


def py_resolve(path, *_):
    try:
        if _os.name != "nt" and isinstance(path, str) and _os_text(path) != path:
            return _posix_resolve_node(path)
        return str(_stdlib312().path_resolve(path))
    except RuntimeError as error:
        raise _PyResolveRuntimeError(str(error)) from None
    except ValueError as error:
        raise _PyResolveValueError(str(error)) from None


def py_stat_is_dir(path, *_):
    return _stat.S_ISDIR(_os.stat(_pathlib.Path(path)).st_mode)


def py_cwd(*_):
    return str(_pathlib.Path.cwd())


def _current_user_name():
    if _os.name == "nt":
        return _os.environ.get("USERNAME")
    import pwd

    try:
        return pwd.getpwuid(_os.geteuid()).pw_name
    except KeyError:
        return None


def py_expanduser(path, *_):
    p = _pathlib.Path(path)
    first = p.parts[0] if p.parts else ""
    if not (p.drive or p.root) and first[:1] == "~" and first != "~":
        if first[1:] != _current_user_name():
            raise RuntimeError("Could not determine home directory.")
    return str(p.expanduser())


def py_is_absolute(path, *_):
    if _os.name == "nt":
        return _stdlib312().win_is_absolute(path)
    return _pathlib.PurePath(path).is_absolute()


_DREAM_SPACES = _re.compile(r"\s+")


def _dream_text(name, text):
    if not isinstance(text, str):
        raise TypeError(f"crabpot: {name} of anything but a string is outside the subset")
    return text


def py_sub_spaces(text, *_):
    return _DREAM_SPACES.sub(" ", _dream_text("pySubSpaces", text))


def py_int_digits(text, *_):
    text = _dream_text("pyIntDigits", text)
    try:
        n = int(text)
    except ValueError:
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




def _posix_resolve(paths):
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
    units = text.encode("utf-16-le", "surrogatepass")[2 * start : 2 * end]
    return units.decode("utf-16-le", "surrogatepass")


def _win32_getenv(name):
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
    for path in paths:
        if not isinstance(path, str):
            raise TypeError("crabpot: path.resolve of anything but strings is outside the subset")
    if _os.name != "nt":
        return _posix_resolve(list(paths))
    return _win32_resolve(list(paths))


def py_home(*_):
    return str(_pathlib.Path.home())


def py_lower(text, *_):
    if not isinstance(text, str):
        raise TypeError("crabpot: pyLower of anything but a string is outside the subset")
    return _js_m_toLowerCase(text)




def performance_now(*_):
    return _time.monotonic() * 1000


def _libc_realpath():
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


_lifted = _js_lifted


def dump_js_value(value, options=_JS_UNDEFINED, float_key=_JS_UNDEFINED, *_):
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




def unlink_sync(path, *_):
    _os.unlink(_node_path(path, "fs.unlinkSync"))
    return _JS_UNDEFINED


def rmdir_sync(path, *rest):
    if rest:
        raise TypeError("crabpot: fs.rmdirSync options are outside the subset")
    _os.rmdir(_node_path(path, "fs.rmdirSync"))
    return _JS_UNDEFINED


PATH_SEP = "\\" if _os.name == "nt" else "/"


def _posix_relative(source, target):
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
    if not isinstance(source, str) or not isinstance(target, str):
        raise TypeError("crabpot: path.relative of anything but strings is outside the subset")
    if _os.name == "nt":
        return _os.path.relpath(target, source)
    return _posix_relative(source, target)


class _ColdFs(_JsObject):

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
    return str(error)


def spawn_retention_child(cwd, home, *_):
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
        subprocess.Popen(
            [sys.executable, "-P", "-m", "bantamkit.storage.retention", _os_text(cwd), _os_text(home)],
            **kwargs,
        )
    except Exception:  # noqa: BLE001 - a spawn this cannot make is never a failed session
        return False
    return True


def hook_message(error, *_):
    return str(error) or error.__class__.__name__


def process_cwd(*_):
    return _os.getcwd()



_SAFE_INTEGER = 2**53 - 1


def _from_js(value):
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
    return _to_js(value)


def repr_value(value, *_):
    if not (isinstance(value, dict) and "t" in value):
        raise TypeError("crabpot: reprValue of anything but a PyValue is outside the subset")
    return _ucd15_repr(repr(_untagged(value)))


def pysem_truthy(value=_JS_UNDEFINED, *_):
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




def parse_json_host_depth(text, *_):
    if not isinstance(text, str):
        raise TypeError("crabpot: parseJsonHostDepth of anything but a string is outside the subset")
    try:
        value = _stdlib312().json_loads(text)
    except _json.JSONDecodeError as error:
        wrapped = PyJSONDecodeError(str(error))
        wrapped.python_error = error
        raise wrapped from None
    return _tagged(value)


def _plain_int(token):
    number = int(token)
    return number if -(2**53) <= number <= 2**53 else _JsBigInt(number)


def parse_json_plain_host_depth(text, *_):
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


_CREATE_NO_WINDOW = 0x08000000


def _no_window():
    import subprocess as _subprocess
    import sys as _sys

    if _sys.platform == "win32":
        return {"creationflags": getattr(_subprocess, "CREATE_NO_WINDOW", _CREATE_NO_WINDOW)}
    return {}


def _spawn_error(code):
    number = getattr(_errno, code)
    return OSError(number, f"spawnSync {code}")


def _signal_name(returncode):
    import signal as _signal

    if returncode >= 0:
        return None
    try:
        return _signal.Signals(-returncode).name
    except ValueError:
        return f"SIG{-returncode}"


def _spawn_quiet(argv, env, timeout):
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
        reader.join(0.2 if killed else None)
    if not any(reader.is_alive() for reader in readers):
        child.stdout.close()
        child.stderr.close()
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

    _js_name = "PyJsonSchemaUnsupported"
    name = "PyJsonSchemaUnsupported"

    def __init__(self, message=_JS_UNDEFINED, *_):
        text = "" if message is _JS_UNDEFINED else _js_str(message)
        _JsError.__init__(self, "jsonschema seam: " + text)


def check_schema(schema, *_):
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




def realpath_sync(path, *rest):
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
    if rest:
        raise TypeError("crabpot: fs.realpathSync.native options are outside the subset")
    return _realpath_native(_node_path(path, "fs.realpathSync.native"))


class Dirent(_JsObject):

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
    kind = _dirent_kind_nt if _os.name == "nt" else _dirent_kind
    with _os.scandir(_node_path(directory, "directoryEntries")) as it:
        return [[entry.name, kind(entry)] for entry in it]


def path_bytes(path, *_):
    return _hash_bytes(path)


def py_starts_with_space(s, *_):
    if type(s) is not str:
        raise TypeError("crabpot: pyStartsWithSpace of anything but a string is outside the subset")
    return s[:1].isspace()




def tmpdir(*_):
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




def assign_own(target, source, *_):
    if not isinstance(target, dict) or not isinstance(source, dict):
        raise TypeError("crabpot: assignOwn of anything but two plain objects is outside the subset")
    target.update(source)
    return _JS_UNDEFINED


def py_cut(s, n, *_):
    if type(s) is not str or type(n) is not int or n < 0:
        raise TypeError("crabpot: pyCut of anything but a string and a count is outside the subset")
    return s[:n]


def py_lstrip(s, *_):
    if type(s) is not str:
        raise TypeError("crabpot: pyLstrip of anything but a string is outside the subset")
    return s.lstrip()


def path_is_absolute(p, *_):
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
    if kind is not _JS_UNDEFINED and kind is not None and kind not in ("dir", "file"):
        raise TypeError("crabpot: fs.symlinkSync types other than dir/file are outside the subset")
    link = _node_path(path, "fs.symlinkSync", "path")
    try:
        _os.symlink(
            _node_path(target, "fs.symlinkSync", "target"), link, target_is_directory=kind == "dir"
        )
    except OSError as error:
        if getattr(error, "winerror", None) == 1314:
            raise PermissionError(_errno.EPERM, _os.strerror(_errno.EPERM), link) from None
        raise
    return _JS_UNDEFINED


def readlink_sync(path, *rest):
    if rest and rest[0] is not _JS_UNDEFINED:
        raise TypeError("crabpot: fs.readlinkSync options are outside the subset")
    p = _node_path(path, "fs.readlinkSync")
    if _os.name == "nt":
        _os.lstat(p)  # a missing path fails as CPython words it
        target = _nt_readlink(p)
        if target is None:
            raise OSError(_errno.EINVAL, "Invalid argument", p)
        return "".join("�" if 0xD800 <= ord(c) <= 0xDFFF else c for c in target)
    return _os.readlink(_os.fsencode(p)).decode("utf-8", "replace")


def is_os_error(e, *_):
    if isinstance(e, OSError):
        return True
    if isinstance(e, _JsError):
        return isinstance(e.__dict__.get("code"), str)
    return False



UC_RECORD_KEY = "pypi"


def uc_read_record_text(path, *_):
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
    try:
        return [True, _stdlib312().json_loads(text, parse_constant=_uc_no_constant)]
    except (ValueError, RecursionError):
        return [False, None]


def uc_update_command(*_):
    try:
        from .. import updatecheck as module
    except ImportError:
        import sys as _sys

        return f'"{_sys.executable}" -E -P -m bantamkit.mcpserver --update'
    return module.update_command()



_MR_TS = _re.compile(
    r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})\.([0-9]{3})Z$"
)


def mr_read_log_text(path, *_):
    try:
        with open(path, encoding="utf-8", errors="replace", opener=_regular_opener) as handle:
            return handle.read()
    except OSError:
        return None


def mr_loads_or_null(text, *_):
    try:
        return _stdlib312().json_loads(text)
    except (ValueError, RecursionError):
        return None


_MR_DAYS_BEFORE_MONTH = (0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334)


def mr_timestamp_ms(text, *_):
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
    return sorted(items, key=key)


def mr_pair_key(a, b, *_):
    return (a, b)


def mr_host_platform(*_):
    import sys as _sys

    return _sys.platform



_HOSTINSTALL = None


def _hostinstall():
    global _HOSTINSTALL
    if _HOSTINSTALL is None:
        try:
            from .. import hostinstall as module
        except ImportError:
            import bantamkit.hostinstall as module
        _HOSTINSTALL = module
    return _HOSTINSTALL


def hi_home_dir(*_):
    return str(_hostinstall()._home())


def hi_parse_host_text(text, *_):
    try:
        return _tagged(_stdlib312().json_loads(text))
    except _json.JSONDecodeError as error:
        raise PyJSONDecodeError(str(error)) from None
    except ValueError as error:
        raise PyBuiltinValueError(str(error)) from None
    except RecursionError:
        raise _JsRangeError("Maximum call stack size exceeded") from None


def ix_entry_mode(path, *_):
    try:
        return _os.lstat(_node_path(path, "fs.lstatSync")).st_mode
    except OSError:
        return -1


def ix_give_permissions(path, mode, *_):
    try:
        _os.chmod(_node_path(path, "fs.chmodSync"), mode)
    except OSError:
        pass
    return _JS_UNDEFINED


def ix_error_at(error, path, *_):
    if error.filename is None:
        return error
    winerror = getattr(error, "winerror", None)
    return OSError(error.errno, error.strerror, path, winerror)


def hi_mode_of(path, *_):
    return _stat.S_IMODE(_os.stat(path).st_mode)


def hi_carry_mode(source, target, *_):
    _os.chmod(target, hi_mode_of(source))
    return _JS_UNDEFINED


def hi_copy_aside(source, target, *_):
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
    module = _hostinstall()
    reader = module._read_config
    if reader is module._READ_CONFIG:
        return None
    return module._tag(reader(_pathlib.Path(path)), {})


def hi_replaced_write(path, data, *_):
    module = _hostinstall()
    writer = module._write_config
    if writer is module._WRITE_CONFIG and module._read_config is module._READ_CONFIG:
        return False
    writer(_pathlib.Path(path), _hi_plain(data))
    return True


def hi_run_claude(argv, *_):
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
    try:
        return _untagged(item)
    except TypeError:
        return _hostinstall()._untag(item, {})


def hi_path_exists(path, *_):
    return bool(_stdlib312().path_exists(_pathlib.Path(path)))


def hi_own_command(*_):
    host = _hostinstall()
    command, extra = host.this_command()
    return {"command": command, "args": extra, "note": host._command_note(command, extra)}


def hi_own_hook_command(*_):
    return _hostinstall()._own_hook_command()


def hi_older_commands(*_):
    older = _hostinstall()._older_commands()
    return [{"command": command, "args": list(args)} for command, args in older]


def hi_hook_line(command, args, *_):
    return _hostinstall().hook_command(command, args)


def hi_same_entry(existing, wanted, *_):
    return bool(_hi_plain(existing) == wanted)


def hi_entry_text(existing, *_):
    return _hi_sorted_text(_hi_plain(existing))


def hi_wanted_text(wanted, *_):
    return _hi_sorted_text(wanted)


def _hi_sorted_text(value):
    return _json.dumps(value, sort_keys=True)


def hi_lift(value, *_):
    return _tagged(value)


def hi_truthy(value, *_):
    return bool(value)


def hi_kept_prefix(home=_JS_UNDEFINED, *_):
    return _os.path.join(homedir() if home is _JS_UNDEFINED else home, ".bantamkit", "mcp")


def hi_kept_cli(prefix=_JS_UNDEFINED, *_):
    root = hi_kept_prefix() if prefix is _JS_UNDEFINED else prefix
    return _os.path.join(root, "node_modules", "bantamkit-mcp", "dist", "cli.js")




def su_parse_index_text(text, *_):
    try:
        return [True, _stdlib312().json_loads(text)]
    except (ValueError, RecursionError):
        return [False, None]




def cr_str(value, *_):
    return str(value)


def cr_bool(value, *_):
    return bool(value)


def cr_iter(value, *_):
    return list(value)


def cr_len(value, *_):
    return len(value)


def cr_item(value, key, *_):
    return value[key]


def cr_get(value, key, fallback, *_):
    return value.get(key, fallback)


def cr_hashable(value, *_):
    hash(value)


def cr_add(left, right, *_):
    return left + right


def cr_sub(left, right, *_):
    return left - right


def cr_eq(left, right, *_):
    return bool(left == right)


def cr_int(value, *_):
    return int(value)


def cr_str_join(separator, items, *_):
    return separator.join(items)


def cr_unpack3(value, *_):
    first, second, third = value
    return [first, second, third]


def cr_json_dumps(value, *_):
    return _json.dumps(value)




class PyJsonSchemaRefusal(_JsError):

    _js_name = "PyJsonSchemaRefusal"
    name = "PyJsonSchemaRefusal"


class PyBuiltinValueError(_JsError, ValueError):

    _js_name = "PyBuiltinValueError"
    name = "ValueError"

    def __reduce__(self):
        return (ValueError, self.args)


PyBuiltinValueError.__module__ = "builtins"
PyBuiltinValueError.__name__ = PyBuiltinValueError.__qualname__ = "ValueError"


def _json_value_error(error):
    wrapped = (
        PyJSONDecodeError(str(error))
        if isinstance(error, _json.JSONDecodeError)
        else PyBuiltinValueError(str(error))
    )
    wrapped.python_error = error
    return wrapped


def cr_json_loads(text, *_):
    try:
        return _stdlib312().json_loads(text)
    except ValueError as error:
        raise _json_value_error(error) from None


def cr_json_document(value, *_):
    return _untagged(value)


def cr_document_failure(document, schema, draft, *_):
    from ..contract import _schema_failure

    found = _schema_failure(document, _untagged(schema), draft)
    if found is None:
        return None
    path, message, value = found
    return {"path": path, "message": message, "instance": _tagged(value)}


_RAW_DECODER = _json.JSONDecoder()


def raw_decode(text, *_):
    if not isinstance(text, str):
        raise TypeError("crabpot: rawDecode of anything but a string is outside the subset")
    try:
        value, end = _stdlib312().json_raw_decode(_RAW_DECODER, text)
    except ValueError as error:
        raise _json_value_error(error) from None
    return [_tagged(value), end]


def py_re_pattern_error(pattern, *_):
    from ..contract import _re_pattern_error

    return _re_pattern_error(pattern)


def py_re_pattern_unsupported(pattern, *_):
    from ..contract import _pattern_unsupported

    return _pattern_unsupported(pattern)


def schema_failure(instance, schema, draft, *_):
    from ..contract import _schema_failure

    found = _schema_failure(_untagged(instance), _untagged(schema), draft)
    if found is None:
        return None
    path, message, value = found
    return {"path": path, "message": message, "instance": _tagged(value)}




def lock_host_name(*_):
    import socket as _socket

    try:
        return _socket.gethostname()
    except OSError:
        return ""


def pid_alive(pid, *_):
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
    stop = _LOCK_BEATS.pop(handle, None)
    if stop is not None:
        stop.set()
    return _JS_UNDEFINED



_WF_COMMAND_MS = 30_000
_WF_REMOVE_MS = 300_000
_WF_MAX_OUTPUT = 256 * 1024 * 1024
_WF_PROC = "/proc"
_WF_STATE = (".workflow", ".shiftwork", ".workflow-jobs")
_WF_WIN_GONE = frozenset({2, 3, 15, 123, 126, 203, 267, 4392})
_WF_WIN_BUSY = frozenset({5, 32, 33, 231, 740, 1314, 1920})
_WF_RM_RETRY = frozenset(
    {_errno.EBUSY, _errno.EMFILE, _errno.ENFILE, _errno.ENOTEMPTY, _errno.EPERM}
)


def _wf_windows():
    return _sys.platform == "win32"


def _wf_gone(error):
    return (
        getattr(error, "errno", None) == _errno.ENOENT
        or getattr(error, "winerror", None) in _WF_WIN_GONE
    )


def _wf_path(p):
    return _node_path(p, "workflow/host.ts")


def _wf_is_folder(st):
    return _stat.S_ISDIR(st.st_mode) and not _nt_link(st)


def _wf_read(p):
    with open(p, "rb") as file:
        return file.read().decode("utf-8", "replace")


def _wf_read_regular(p):
    return read_regular(p).decode("utf-8", "replace")


def _wf_run(argv, env, timeout):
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
    if not text.endswith("\n"):
        return text
    return text[:-2] if text.endswith("\r\n") else text[:-1]


def wf_file_size(p, *_):
    try:
        st = _os.stat(_wf_path(p))
    except (OSError, ValueError, _JsTypeError):
        return None
    if _stat.S_ISDIR(st.st_mode):
        return None
    return st.st_size if _stat.S_ISREG(st.st_mode) else -1


def wf_private_folder(p, *_):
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
    try:
        st = _os.lstat(_wf_path(p))
    except (OSError, ValueError, _JsTypeError) as error:
        gone = _wf_gone(error) or getattr(error, "errno", None) == _errno.ENOTDIR
        return "missing" if gone else None
    if _nt_link(st):
        return "link"
    return "folder" if _stat.S_ISDIR(st.st_mode) else "file"


def wf_file_id(p, *_):
    try:
        st = _os.stat(_wf_path(p))
    except (OSError, ValueError, _JsTypeError):
        return None
    return f"{st.st_dev}:{st.st_ino}"


def wf_device_of(p, *_):
    try:
        return str(_os.lstat(_wf_path(p)).st_dev)
    except (OSError, ValueError, _JsTypeError):
        return None


def wf_real_path(p, *_):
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
        in_maps = real.replace("\n", "\\012")
        for pid in pids:
            if not _re.fullmatch(r"[0-9]+", pid):
                continue
            names, mapped = _wf_proc_names(pid)
            if any(holds(n, real) for n in names) or any(holds(n, in_maps) for n in mapped):
                found.add(int(pid))
        return sorted(found)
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
    return sorted(found) if saw_self else None


def wf_look_into(p, *_):
    seen = {"bytes": 0, "state": "", "worktrees": [], "repos": [], "mount": ""}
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
    records = [r for r in out.split("\0") if r != ""]
    if not any(r.startswith("?? ") and ".workflow/" in r for r in records):
        return records
    prefix = _wf_git(folder, ["rev-parse", "--show-prefix"])
    if prefix is None or prefix[0] != 0:
        return None
    state = f"?? {_wf_line(prefix[1])}.workflow/"
    return [r for r in records if not r.startswith(state)]


def _wf_changed_submodules(folder, options, spec, untracked):
    files = _wf_git(folder, [*options, "ls-files", "-s", "-z", "--full-name", "--", spec])
    if files is None or files[0] != 0:
        return None
    links = [r for r in files[1].split("\0") if r.startswith("160000 ")]
    if not links:
        return []
    place = wf_git_place(folder)
    if place is None or place["top"] == "":
        return None
    changed = []
    for name in dict.fromkeys(r.partition("\t")[2] for r in links):
        below = f"{place['top']}/{name}"
        if wf_path_kind(f"{below}/.git") == "missing":
            continue
        if wf_real_path(below) != below:
            changed.append(name)
            continue
        asked = ["--porcelain", "-z", untracked, "--ignore-submodules=dirty"]
        s = _wf_git(below, ["status", *asked])
        deeper = _wf_changed_submodules(below, [], ":/", untracked)
        if s is None or s[0] != 0 or deeper is None:
            return None
        if s[1] != "" or deeper:
            changed.append(name)
    return changed


def wf_tree_of(folder, *_):
    head = _wf_git(folder, ["rev-parse", "--verify", "--quiet", "HEAD^{tree}"])
    if head is None or head[0] != 0:
        return None
    untracked = "--untracked-files=normal"
    asked = ["--porcelain", "-z", untracked, "--ignore-submodules=dirty"]
    s = _wf_git(folder, ["status", *asked])
    if s is None or s[0] != 0:
        return None
    changes = _wf_without_state(folder, s[1])
    below = _wf_changed_submodules(folder, [], ":/", untracked)
    if changes is None or below is None:
        return None
    return {"tree": head[1].strip(), "clean": not changes and not below}


def wf_changed_files(p, untracked, *_):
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
    below = _wf_changed_submodules(folder, options, spec, mode)
    return None if below is None else [*found, *(n for n in below if n not in found)]


def wf_tracked_in(p, *_):
    folder = _posix_dirname(p)
    name = f":(icase,literal){_posix_basename(p)}"
    ran = _wf_git(folder, ["ls-files", "-z", "--full-name", "--", name])
    if ran is None:
        return None
    if _wf_no_files(folder, ran):
        return ""
    return ran[1].split("\0")[0] if ran[0] == 0 else None


def wf_ignored_in(worktree, p, *_):
    asked = ["--others", "--ignored", "--exclude-standard", "--", p]
    ran = _wf_git(worktree, ["--literal-pathspecs", "ls-files", "-z", *asked])
    return None if ran is None or ran[0] != 0 else ran[1].split("\0")[0]


def wf_has_own_commits(repo, *_):
    bare = all(wf_path_kind(f"{repo}/{n}") != "missing" for n in ("HEAD", "objects", "refs"))
    named = ["--git-dir=."] if bare else []
    asked = [*named, "rev-list", "--max-count=1", "--all", "--not", "--remotes"]
    ran = _wf_git(repo, asked)
    return None if ran is None or ran[0] != 0 else ran[1].strip() != ""


def wf_git_place(folder, *_):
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
    head = _wf_git(worktree, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])
    if head is None or head[0] != 0:
        return None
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
    return _secrets.token_hex(8)


def wf_make_folder(p, *_):
    try:
        _os.makedirs(_wf_path(p), exist_ok=True)
        return True
    except (OSError, ValueError, _JsTypeError):
        return False


def wf_remove_empty(p, *_):
    try:
        _os.rmdir(_wf_path(p))
        return True
    except (OSError, ValueError, _JsTypeError):
        return False


def wf_rename(old, new, *_):
    try:
        _os.replace(_wf_path(old), _wf_path(new))
        return "moved"
    except (OSError, ValueError, _JsTypeError) as error:
        busy = getattr(error, "errno", None) == _errno.EBUSY
        return "busy" if busy or getattr(error, "winerror", None) in _WF_WIN_BUSY else None


def _wf_rm(p):
    for wait in (0.1, 0.2, 0):
        error = _remove_all(p)
        if error is None or error.errno == _errno.ENOENT:
            return True
        if error.errno not in _WF_RM_RETRY:
            return False
        _time.sleep(wait)
    return False


def _wf_unlock_folders(p):
    folders = [p]
    while folders:
        at = folders.pop()
        if not _wf_is_folder(_os.lstat(at)):
            continue
        _os.chmod(at, 0o700)
        with _os.scandir(at) as entries:
            folders.extend(e.path for e in entries if e.is_dir(follow_symlinks=False))


def wf_remove_tree(p, *_):
    try:
        path = _wf_path(p)
        if _wf_rm(path):
            return True
        _wf_unlock_folders(path)
        return _wf_rm(path)
    except (OSError, ValueError, _JsTypeError, RecursionError):
        return False




class _DrafterLink(_JsObject):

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
    if type(e) is _JsError and str(e).startswith("not a retention timestamp: "):
        return "ValueError"
    return "OSError" if isinstance(e, OSError) else type(e).__name__


def elapsed_clock(clock=None, *_):
    read = clock if callable(clock) else _time.monotonic_ns
    t0 = read()
    return lambda *_: (read() - t0) // 1_000_000


def catchable_drafter(drafter, *_):
    return _DrafterLink(drafter)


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


def ev_repr(v, *_):
    return _ucd15_repr(repr(v))


def ev_row_digits(prompt, prefix, width, *_):
    pattern = rf"(?<!\d){_re.escape(prefix)}\d{{{width}}}(?!\d)"
    return [token[len(prefix) :] for token in _re.findall(pattern, prompt)]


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
    return round(float(_js_num(x)), int(_js_num(ndigits)))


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
    return bytes.fromhex(hex_ + "0" if len(hex_) % 2 else hex_).decode("utf-16-be", "replace")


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

    from ..contract import extract_json

    data = unparsed = path = None
    message = ""
    try:
        data = extract_json(content)
        jsonschema.validate(data, schema)
    except ValueError as error:
        data, unparsed = None, error
    except jsonschema.ValidationError as error:
        data, path, message = None, list(error.absolute_path), error.message
    return {"data": data, "unparsed": unparsed, "path": path, "message": message}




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


def _el():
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
    return _json.dumps(payload, ensure_ascii=False, sort_keys=sort_keys)


def cv_sorted_ids(ids, *_):
    return sorted(ids)


def cv_tell_row(on_row, row, *_):
    on_row(row)

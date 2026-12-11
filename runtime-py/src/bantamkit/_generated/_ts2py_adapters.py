# ts2py adapters: hand-written Python for the imports and Node globals ts2py does not compile.
# Every name here is declared in tools/ts2py-bantamkit/ts2py.toml with the reason it is faithful,
# and RULES.md (Adapters) records how each was measured. Nothing else may be imported this way.
# Shipped form (J90-P2): comments are in tools/ts2py/python/ts2py/ and tools/ts2py-bantamkit/.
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

from ._ts2py_runtime import (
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
    _JsSyntaxError,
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

if _typing.TYPE_CHECKING:

    class BantamError(_JsError):
        pass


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
    "assets_root",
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
    "parse_native",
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
    "py_join_keeping_trailing_sep",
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
    "first_token_tab",
    "parse_config_document",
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
    "load_skill",
    "load_lang",
    "path_resolve",
    "py_home",
    "py_lower",
    "py_has_alnum",
    "py_is_alpha",
    "py_starts_with_space",
    "py_starts_with_alpha",
    "py_ends_with_alpha",
    "realpath_sync",
    "realpath_sync_native",
]


def py_float_repr(x):
    return repr(float(_js_num(x)))


def py_strip(s):
    return s.strip()


class TextDecoder(_JsObject):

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




def py_repr(s):
    if not isinstance(s, str):
        raise TypeError("ts2py: pyRepr of anything but a string is outside the subset")
    return repr(s)


def cmp_codepoint(a, b, *_):
    if not (isinstance(a, str) and isinstance(b, str)):
        raise TypeError("ts2py: cmpCodepoint of anything but two strings is outside the subset")
    for x, y in zip(a, b, strict=False):
        if x != y:
            return -1 if x < y else 1
    return len(a) - len(b)


cmp_codepoint._js_codepoint_order = True


def process_env(name):
    if not isinstance(name, str):
        raise TypeError("ts2py: process.env read by anything but a string is outside the subset")
    return _os.environ.get(name, _JS_UNDEFINED)


def assets_root():
    from ..assets import assets_root as _assets_root

    return str(_assets_root())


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
        raise TypeError("ts2py: fs.readFileSync with an encoding but 'utf8' is outside the subset")
    with open(_node_path(path, "fs.readFileSync"), "rb") as handle:
        data = handle.read()
    return data.decode("utf-8", "replace")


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
    for part in parts:
        if not isinstance(part, str):
            if part is _JS_UNDEFINED or part is None:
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
            raise TypeError("ts2py: fs.statSync options other than bigint are outside the subset")
        bigint = _js_truthy(options["bigint"])
    st = _os.stat(_node_path(path, "fs.statSync"))
    return BigIntStats(st) if bigint else Stats(st)


def lstat_sync(path, *rest):
    bigint = False
    if rest:
        options = rest[0]
        only = len(rest) == 1 and isinstance(options, dict) and len(options) == 1
        if not (only and "bigint" in options):
            raise TypeError("ts2py: fs.lstatSync options other than bigint are outside the subset")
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
        raise TypeError("ts2py: fs.fstatSync of anything but a descriptor is outside the subset")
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
                "ts2py: fs.readdirSync options other than withFileTypes are outside the subset"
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
        raise TypeError("ts2py: fs.mkdirSync without {recursive: true} is outside the subset")
    _os.makedirs(_node_path(path, "fs.mkdirSync"), exist_ok=True)
    return _JS_UNDEFINED


def rename_sync(old, new, *_):
    _os.replace(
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
            f"ts2py: fs.openSync with flags {flags!r} or that mode is outside the subset"
        )
    return _os.open(_node_path(path, "fs.openSync"), _OPEN_FLAGS[flags] | _BINARY, mode)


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
        raise TypeError("ts2py: fs.fsyncSync of anything but a descriptor is outside the subset")
    _uv_fsync(fd)
    return _JS_UNDEFINED


def close_sync(fd, *_):
    if isinstance(fd, bool) or not isinstance(fd, int):
        raise TypeError("ts2py: fs.closeSync of anything but a descriptor is outside the subset")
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
        raise TypeError("ts2py: fs.writeSync with that offset or length is outside the subset")
    if rest or not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("ts2py: fs.writeSync of anything but (fd, buffer) is outside the subset")
    return _os.write(fd, data)


def read_sync(fd, buffer, offset, length, position, *_):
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
        raise TypeError("ts2py: path.dirname of anything but a string is outside the subset")
    return _win32_dirname(path) if _os.name == "nt" else _posix_dirname(path)


def path_basename(path, *rest):
    if rest or not isinstance(path, str):
        raise TypeError("ts2py: path.basename of anything but one string is outside the subset")
    return _win32_basename(path) if _os.name == "nt" else _posix_basename(path)


def _zlib_error(message, code):
    error = _JsError(message)
    error.code = code
    return error


def gzip_sync(data, *rest):
    if rest or not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("ts2py: zlib.gzipSync of anything but a buffer is outside the subset")
    return _gzip.compress(bytes(data), mtime=0)


def gunzip_sync(data, *rest):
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
    if rest or isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise TypeError("ts2py: crypto.randomBytes of anything but a count is outside the subset")
    return _os.urandom(size)


def buffer_from(value, encoding=_JS_UNDEFINED, *_):
    if encoding is _JS_UNDEFINED and isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value)
    if encoding == "latin1" and isinstance(value, str):
        if value.isascii() or max(value) <= "\xff":
            return value.encode("latin-1")
        return bytes(ord(unit) & 0xFF for unit in _js_code_units(value))
    if not isinstance(value, str) or encoding not in (_JS_UNDEFINED, "utf8", "utf-8"):
        raise TypeError("ts2py: Buffer.from of anything but a string as utf8 is outside the subset")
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
            "ts2py: Buffer.concat of anything but a list of buffers is outside the subset"
        )
    return b"".join(items)


def buffer_alloc(size, *rest):
    if rest or isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise TypeError("ts2py: Buffer.alloc of anything but a count is outside the subset")
    return bytearray(size)


def buffer_alloc_unsafe(size, *rest):
    if rest or isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise TypeError("ts2py: Buffer.allocUnsafe of anything but a count is outside the subset")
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


def py_join_keeping_trailing_sep(directory, name):
    return py_join(directory, name)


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
        raise TypeError("ts2py: pyPow of a negative base is outside the subset")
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
        raise TypeError("ts2py: pyRealpath of anything but a string path is outside the subset")
    return _os.path.realpath(_os_text(path))


_HASHES = {"sha256": _hashlib.sha256, "sha1": _hashlib.sha1}


class Hash(_JsObject):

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
            self._live().update(data)
            return self
        if isinstance(data, str) and encoding == "latin1":
            self._live().update(_latin1(data))
            return self
        if not isinstance(data, str) or encoding not in (_JS_UNDEFINED, "utf8", "utf-8"):
            raise TypeError(
                "ts2py: hash.update of anything but a string ('utf8', the default, or 'latin1')"
                " or a Buffer is outside the subset"
            )
        self._live().update(_hash_bytes(data))
        return self

    def digest(self, encoding=_JS_UNDEFINED, *_):
        if encoding != "hex":
            raise TypeError("ts2py: hash.digest of anything but 'hex' is outside the subset")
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


def hash_hex_int(algorithm, data, digits):
    if type(data) is str:
        digest = _HASHES[algorithm](_hash_bytes(data))
        if digits & 1:
            return int(digest.hexdigest()[:digits], 16)
        return int.from_bytes(digest.digest()[: digits >> 1], "big")
    return int(hash_hex(algorithm, data)[:digits], 16)


def create_hash(algorithm, *_):
    return Hash(algorithm)


def _lazy_bantam_error():
    try:
        from ..client import BantamError as python_base
    except ImportError:
        bases = (_JsError,)
    else:
        bases = (_JsError, python_base)

    def __init__(self, message=_JS_UNDEFINED, *_):
        _JsError.__init__(self, message)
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


def _lazy_asset_not_found():
    from ..assets import AssetNotFound as python_class

    def __init__(self, message=_JS_UNDEFINED, *_):
        _JsError.__init__(self, message)
        self.name = type(self)._js_name

    return type(
        "AssetNotFound",
        (_JsError, python_class),
        {
            "__doc__": "`AssetNotFound` (runtime-ts/src/assets.ts): bantamkit.assets.AssetNotFound "
            "with JS's Error face, raised by the asset adapters for the reference's own.",
            "__module__": __name__,
            "_js_name": "AssetNotFound",
            "_js_own": frozenset(),
            "_js_own_methods": frozenset(),
            "__init__": __init__,
        },
    )


def _asset_not_found(error):
    cls = globals().get("AssetNotFound") or __getattr__("AssetNotFound")
    return cls(str(error))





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
DocZlibError = _doc_error_class("error", (_zlib.error,), "error")
DocZipKeyError = _doc_error_class("KeyError", (KeyError,), "RangeError")
DocZipMethodUnsupported = _doc_error_class(
    "ZipMethodUnsupported", (RuntimeError,), "DocumentReadError"
)


class DocZipMemberUnreadable(_JsError, RuntimeError):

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
    except _zipfile.BadZipFile as error:
        raise DocBadZipFile(str(error)) from None
    except UnicodeDecodeError as error:
        raise DocZipNameNotUtf8(error.object) from None

_DOC_RESTATED = (
    DocBadZipFile,
    DocXmlParseError,
    DocZlibError,
    DocZipKeyError,
    DocZipMemberUnreadable,
    DocZipNameNotUtf8,
)
_DOC_LIBRARY = (_zipfile.BadZipFile, _zlib.error, _ET.ParseError, KeyError, RuntimeError)


class DocXmlElement(_JsObject):

    _js_name = "XmlElement"
    _js_own = frozenset({"tag", "attrs", "text", "children", "get", "find", "first", "iter"})
    _js_own_methods = frozenset({"get", "find", "first", "iter"})

    def __init__(self, element=None, *_):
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


def doc_html_head(stripped, *_):
    return _docread_module()._HTML_HEAD.search(stripped[:2048]) is not None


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


def doc_decode_body(payload, charset, *_):
    if payload is None:
        return ""
    return _docread_module()._decoded_payload(bytes(payload), charset or "utf-8")


def doc_mime_leaves(raw, *_):
    import email
    import email.policy

    message = email.message_from_bytes(bytes(raw), policy=email.policy.default)
    out = []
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
    return out


class _DocMimeLeaf(dict):

    __slots__ = ("part",)


def doc_decode_leaf(leaf, *_):
    docread = _docread_module()
    decoded_body = docread._decoded_body
    if decoded_body is docread._ORIGINAL["_decoded_body"]:
        return doc_decode_body(leaf["payload"], leaf["charset"])
    return decoded_body(leaf.part)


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
    try:
        zf._zf.getinfo(name)
    except KeyError:
        raise refusal from None
    raise refusal


def doc_html_rows(markup, *_):
    return list(_docread_module().html_rows(markup))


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
_DOC_SHIFT_JIS_LABELS = frozenset(
    {"shift-jis", "sjis", "x-sjis", "csshiftjis", "ms932", "windows-31j"}
)
_DOC_WINDOWS_874_LABELS = frozenset({"windows-874", "dos-874", "iso885911"})
_DOC_UTF7_LABELS = frozenset({"utf-7", "utf7", "u7", "unicode-1-1-utf-7", "csunicode11utf7"})
_DOC_SJIS_SWAP = {0x1A: 0x1C, 0x1C: 0x7F, 0x7F: 0x1A}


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


def _doc_xml_as_port_reads(data):
    body = data[3:] if data[:3] == b"\xef\xbb\xbf" else data
    if body[:2] in (b"\xff\xfe", b"\xfe\xff", b"<\x00", b"\x00<"):
        return None
    if not body.startswith(b"<?xml"):
        return None
    match = _DOC_XML_DECL.match(body[:1024])
    if match is None or match.group(3) is None:
        return None
    declared = match.group(3).decode("ascii").lower()
    name = declared.replace("_", "-")
    if name in _DOC_UTF7_LABELS:
        raise DocXmlEncodingError(f"unknown encoding: {declared}")
    try:
        if name in _DOC_SHIFT_JIS_LABELS:
            return _doc_decode_shift_jis(body)
        if name in _DOC_WINDOWS_874_LABELS:
            import codecs

            return codecs.charmap_decode(body, "strict", _doc_windows_874_table())[0]
    except UnicodeDecodeError:
        raise DocXmlParseError("not well-formed (invalid token)") from None
    return None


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
    import posixpath

    if any(segment in (".", "..") for segment in member.split("/")):
        return _node_posix_join(
            _node_posix_dirname(member), "_rels", _node_posix_basename(member) + ".rels"
        )
    return posixpath.join(posixpath.dirname(member), "_rels", posixpath.basename(member) + ".rels")


def doc_posix_dirname(member, *_):
    import posixpath

    return posixpath.dirname(member)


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


def doc_is_unreadable_optional(error, *_):
    return isinstance(
        error, (_ET.ParseError, KeyError, OSError, RuntimeError, _zipfile.BadZipFile, _zlib.error)
    )


def doc_error_message(error, *_):
    return str(error)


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
    docread = _docread_module()
    if kind == "pdf":
        return docread._EXTRACT_PDF(docread.Path(path))
    if kind in ("doc", "rtf"):
        return docread.extract_textutil(docread.Path(path), kind)
    return None


def __getattr__(name):
    if name == "BantamError":
        cls = _lazy_bantam_error()
        globals()["BantamError"] = cls
        return cls
    if name == "PyScalar":
        from .pyyaml import PyScalar as value
    elif name == "VALID_OUTCOMES":
        from .factfile import VALID_OUTCOMES as value
    elif name == "FactParseError":
        from .factfile import FactParseError as value
    elif name == "AssetNotFound":
        value = _lazy_asset_not_found()
    elif name == "CANDIDATE_DIMENSIONS":
        from ..experiment import CANDIDATE_DIMENSIONS as _dimensions

        value = list(_dimensions)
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
        raise TypeError("ts2py: a CountsView is never built in Python")

    def scan(self, *_):  # pragma: no cover - never constructed
        raise TypeError("ts2py: a CountsView is never built in Python")


# ---------------------------------------------------------------- J89-4a (#316 G3 U2): store


def homedir(*_):
    return str(_pathlib.Path.home())


_WORD_SEARCH = {}


def py_search_word(alternatives, text, *_):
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
    if not isinstance(value, str) or encoding not in (_JS_UNDEFINED, "utf8", "utf-8"):
        raise TypeError(
            "ts2py: Buffer.byteLength of anything but a string as utf8 is outside the subset"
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
        raise TypeError("ts2py: writing a Map an index adapter answered is outside the subset")

    def delete(self, key):
        raise TypeError("ts2py: writing a Map an index adapter answered is outside the subset")


def _native_bantam_error(error):
    cls = globals().get("BantamError") or __getattr__("BantamError")
    if isinstance(error, cls):
        return error
    return cls(str(error))


def _native_meta(front):
    import yaml

    from ..memory.factcodec import _Opaque, load_frontmatter

    def held(value):
        if value is None or type(value) is str:
            return value
        if type(value) is list:
            return [held(item) for item in value]
        if type(value) is dict:
            return {key: held(item) for key, item in value.items() if type(key) is str}
        return _Opaque(value)

    try:
        meta = load_frontmatter(front)
    except (ValueError, yaml.YAMLError):
        return {}
    return held(meta) if isinstance(meta, dict) else {}


_NATIVE_EXTRA_LINE = _re.compile("(?:^|[\n\r\u2028\u2029])[ \t]*(?:tags|links):")


def parse_native(path, *_):
    from ..client import BantamError as _Native
    from ..memory.divergence import parse_fact

    if not isinstance(path, str):
        raise TypeError("ts2py: parseNative of anything but a string path is outside the subset")
    try:
        stored = parse_fact(path)
    except _Native as error:
        raise _native_bantam_error(error) from None
    meta = {}
    try:
        parts = _pathlib.Path(path).read_text(encoding="utf-8").split("---\n", 2)
    except (OSError, ValueError):
        parts = []
    front = parts[1] if len(parts) == 3 else ""
    if _NATIVE_EXTRA_LINE.search(front):
        meta = _native_meta(front)
    return {
        "name": stored.name,
        "description": stored.description,
        "type": stored.type,
        "body": stored.body,
        "meta": meta,
        "front": front,
    }


_FACTFILE = []


def _factfile(name):
    if not _FACTFILE:
        from . import factfile as _ff

        _FACTFILE.append(_ff)
    return getattr(_FACTFILE[0], name)


def extra_of(meta, *_):
    return _factfile("extra_of")(meta)


def _factcodec():
    try:
        from ..memory import factcodec as codec
    except ImportError:
        return None
    return codec


def format_fact(fact, *_):
    codec = _factcodec()
    if codec is None:
        return _factfile("format_fact")(fact)
    return codec.held_fact_text(fact)


def lifecycle_of(meta, *_):
    return _factfile("lifecycle_of")(meta)


def parse_frontmatter(front, *_):
    codec = _factcodec()
    if codec is None:
        return _factfile("parse_frontmatter")(front)
    return codec.held_frontmatter(front)


def parse_frontmatter_codec(front, *_):
    return _factfile("parse_frontmatter")(front)


def is_text_key(key, *_):
    return _factfile("is_text_key")(key)


def well_formed(text, *_):
    if type(text) is str:
        try:
            text.encode("utf-8")
        except UnicodeEncodeError:
            pass
        else:
            return text
    return _factfile("well_formed")(text)


def py_list(value, *_):
    return _factfile("py_list")(value)


def py_split(text, sep, maxsplit, *_):
    return _factfile("py_split")(text, sep, maxsplit)


def py_truthy(value=_JS_UNDEFINED, *_):
    return _factfile("py_truthy")(value)


def today_local(*args):
    return _factfile("today_local")(*args[:1])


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
    if not isinstance(path, str):
        raise TypeError("ts2py: pyLexists of anything but a string path is outside the subset")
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
    _os.replace(_store_path(source, "pyReplace"), _store_path(target, "pyReplace"))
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
    _pathlib.Path(_store_path(path, "pyWriteText")).write_text(text, encoding="utf-8")
    return _JS_UNDEFINED


def py_write_text_atomic(path, text, *_):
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
    if not isinstance(error, OSError):
        raise TypeError("ts2py: pyOSErrorText of anything but an OSError is outside the subset")
    return str(error)


def py_os_error_strerror(error, *_):
    if not isinstance(error, OSError):
        raise TypeError("ts2py: pyOSErrorStrerror of anything but an OSError is outside the subset")
    return str(error.strerror)


def sorted_path_names(names, *_):
    return sorted(names, key=_os.path.normcase)




class PyJSONDecodeError(_JsError):

    _js_name = "PyJSONDecodeError"
    name = "PyJSONDecodeError"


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


_PARSE_JSON_DEPTH = 512

_JSON_NESTING = _re.compile(r'"(?:[^"\\]+|\\.)*"?|[\[\]{}]', _re.DOTALL)


def _json_too_deep(text):
    if text.count("[") + text.count("{") <= _PARSE_JSON_DEPTH:
        return False
    depth = 0
    for match in _JSON_NESTING.finditer(text):
        token = match.group()
        if token[0] == '"':
            continue
        if token in "[{":
            depth += 1
            if depth > _PARSE_JSON_DEPTH:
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
        raise TypeError("ts2py: parseJson of anything but a string is outside the subset")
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
    raise TypeError("ts2py: parseJsonJs of a " + kind.__name__ + " is outside the subset")


_JSON_DIGITS_TO_ZERO = bytes.maketrans(b"123456789", b"000000000")
_JSON_SIXTEEN_ZEROS = b"0" * 16


def parse_json_js(text, *_):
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
            raise TypeError("ts2py: dumpJson of anything but a PyValue is outside the subset")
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
        raise TypeError("ts2py: dumpJson with those options is outside the subset")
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
            "ts2py: encodeBasestringAscii of anything but a string is outside the subset"
        )
    return _json.encoder.encode_basestring_ascii(text)


def py_decode_utf8(data, *_):
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("ts2py: pyDecodeUtf8 of anything but a Buffer is outside the subset")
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



_TAB_PROBLEM = "found character '\\t' that cannot start any token"

_GRANT_CONFIG = []

_GRANT_TOO_DEEP = "the document is nested too deeply to read"


class _GrantConfigUnreadable(Exception):
    """A config `yaml.safe_load` raised on with something other than a `yaml.YAMLError` (J89-5d):
    refused through the same `invalid memory config <path>: <reason>` sentence."""


def _grant_config_load(text):
    if _GRANT_CONFIG and _GRANT_CONFIG[0][0] == text:
        return _GRANT_CONFIG[0][1], _GRANT_CONFIG[0][2]
    import yaml

    value, error = None, None
    try:
        value = yaml.safe_load(text)
    except yaml.YAMLError as e:
        error = e
    except RecursionError:
        error = _GrantConfigUnreadable(_GRANT_TOO_DEEP)
    except ValueError as e:
        error = _GrantConfigUnreadable(str(_stdlib312().pin_datetime_error(e)))
    _GRANT_CONFIG[:] = [(text, value, error)]
    return value, error


def first_token_tab(text, *_):
    if not isinstance(text, str):
        raise TypeError("ts2py: firstTokenTab of anything but a string is outside the subset")
    import yaml.scanner

    try:
        _, error = _grant_config_load(text)
    except BaseException:
        _GRANT_CONFIG.clear()
        raise
    if not isinstance(error, yaml.scanner.ScannerError) or error.problem != _TAB_PROBLEM:
        return None
    mark = error.problem_mark
    if mark is None:
        return None
    return [mark.line + 1, mark.column + 1]


def _config_item(item):
    if isinstance(item, str) and "\0" not in item:
        return {"kind": "str", "value": item}
    return {"kind": "other", "value": None}


def parse_config_document(text, *_):
    if not isinstance(text, str):
        raise TypeError("ts2py: parseConfigDocument of anything but a string is outside the subset")
    value, error = _grant_config_load(text)
    _GRANT_CONFIG.clear()
    if error is not None:
        raise _JsError(str(error))
    if value is None:
        return {"kind": "null"}
    if not isinstance(value, dict):
        return {"kind": "other"}
    entries = _JsMap()
    for key, entry in value.items():
        if type(key) is not str:
            continue
        if isinstance(entry, list):
            entries.set(key, {"kind": "seq", "items": [_config_item(i) for i in entry]})
        else:
            entries.set(key, {"kind": "other", "value": None})
    return {"kind": "mapping", "entries": entries}


def py_is_file(path, *_):
    return _stdlib312().path_is_file(_pathlib.Path(path))


def py_stat_is_file(path, *_):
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

    _js_name = "RuntimeError"
    name = "RuntimeError"


_PyResolveRuntimeError.__module__ = "builtins"
_PyResolveRuntimeError.__qualname__ = "RuntimeError"


class _PyResolveValueError(_JsError, ValueError):

    _js_name = "ValueError"
    name = "ValueError"


_PyResolveValueError.__module__ = "builtins"
_PyResolveValueError.__qualname__ = "ValueError"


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


def py_expanduser(path, *_):
    return str(_pathlib.Path(path).expanduser())


def py_is_absolute(path, *_):
    if _os.name == "nt":
        return _stdlib312().win_is_absolute(path)
    return _pathlib.PurePath(path).is_absolute()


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
    body = _dream_text("pyUnresolvedTerms", body)
    return [m.group(0) for m in _DREAM_UNRESOLVED.finditer(body)]


def py_slot_groups(text, *_):
    text = _dream_text("pySlotGroups", text)
    m = _DREAM_SLOT.match(_DREAM_BULLET.sub("", text))
    return None if m is None else [m.group("subject"), m.group("value")]


def py_sub_spaces(text, *_):
    return _DREAM_SPACES.sub(" ", _dream_text("pySubSpaces", text))


def py_int_digits(text, *_):
    text = _dream_text("pyIntDigits", text)
    try:
        n = int(text)
    except ValueError:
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
            raise TypeError("ts2py: path.resolve of anything but strings is outside the subset")
    if _os.name != "nt":
        return _posix_resolve(list(paths))
    return _win32_resolve(list(paths))


def py_home(*_):
    return str(_pathlib.Path.home())


def py_lower(text, *_):
    if not isinstance(text, str):
        raise TypeError("ts2py: pyLower of anything but a string is outside the subset")
    return _js_m_toLowerCase(text)


def load_skill(name, *_):
    from ..assets import load_skill as _load

    return _load(name)


def load_lang(name, *_):
    from ..assets import AssetNotFound as _AssetNotFound
    from ..assets import load_lang as _load

    try:
        return _load(name)
    except _AssetNotFound as error:
        if isinstance(error, _JsError):
            raise
        raise _asset_not_found(error) from None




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


_lifted = _js_lifted


def dump_js_value(value, options=_JS_UNDEFINED, float_key=_JS_UNDEFINED, *_):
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




def unlink_sync(path, *_):
    _os.unlink(_node_path(path, "fs.unlinkSync"))
    return _JS_UNDEFINED


def rmdir_sync(path, *rest):
    if rest:
        raise TypeError("ts2py: fs.rmdirSync options are outside the subset")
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
        raise TypeError("ts2py: path.relative of anything but strings is outside the subset")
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


class _SkillreportDeps(_JsObject):

    _js_name = "Object"
    _js_own = frozenset({"selectAdapter"})
    _js_own_methods = frozenset({"selectAdapter"})

    def selectAdapter(self, home, *_):
        from bantamkit import skillreport as _skillreport

        return _skillreport._select_seam(home)


skillreportDeps = _SkillreportDeps()


def cold_error_text(error, *_):
    return str(error)


def _fsync_dir(directory):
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
        subprocess.Popen(
            [sys.executable, "-m", "bantamkit.storage.retention", _os_text(cwd), _os_text(home)],
            **kwargs,
        )
    except Exception:  # noqa: BLE001 - a spawn this cannot make is never a failed session
        return False
    return True


def hook_message(error, *_):
    return str(error) or error.__class__.__name__





def hook_write_stdout(text, *_):
    import sys as _sys

    _sys.stdout.buffer.write(text.encode("utf-8"))
    _sys.stdout.buffer.flush()
    return _JS_UNDEFINED


def hook_set_env(name, value, *_):
    _os.environ[name] = value
    return _JS_UNDEFINED


def hook_update_signal(home, warn, *_):
    return {"line": None, "state": None, "probe": "node-only"}


def _hook_decoded(raw):
    if raw is None:
        return ""
    if isinstance(raw, bytes):
        return raw.decode("utf-8", "replace")
    return str(raw)


def hook_compact_child(store_root, budget, reserve, *_):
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
    from bantamkit.memory import retrieval as _retrieval

    return _retrieval.W_CONTEXT


def hook_native_realpath(filename, *_):
    if _os.name == "nt":
        try:
            return realpath_sync_native(filename)
        except Exception:  # noqa: BLE001 - `realDir`'s bare catch
            return path_resolve(filename)
    return _os.path.realpath(filename)


def hook_same_store(store, profile, *_):
    return _os.path.realpath(_os_text(store)) == _os.path.realpath(_os_text(profile))


def hook_cut_out(text, n, *_):
    return text[: int(n)]


def hook_prompt_chars(prompt, *_):
    return len(prompt)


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
    raise TypeError("ts2py: toJs of anything but a PyValue is outside the subset")


def to_js(value, *_):
    if not (isinstance(value, dict) and "t" in value):
        raise TypeError("ts2py: toJs of anything but a PyValue is outside the subset")
    return _to_js(value)


def repr_value(value, *_):
    if not (isinstance(value, dict) and "t" in value):
        raise TypeError("ts2py: reprValue of anything but a PyValue is outside the subset")
    return repr(_untagged(value))


def pysem_truthy(value=_JS_UNDEFINED, *_):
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


def schema_error(output, schema, *_):
    from ..contract import schema_error as _schema_error

    if isinstance(schema, dict) and set(schema) <= {"t", "v"} and schema.get("t") in (
        "null", "bool", "int", "float", "str", "list", "dict",
    ):
        schema = _untagged(schema)
    return _schema_error(output, schema)


_WORKPLAN = []


def workplan_plan(nodes, *_):
    if not _WORKPLAN:
        from . import workplan as _wp

        _WORKPLAN.append(_wp)
    return _WORKPLAN[0].plan(nodes)


def full_sha(ref=_JS_UNDEFINED, *_):
    from ..experiment import full_sha as _full_sha

    return _full_sha(None if ref is _JS_UNDEFINED else ref)


def score_value(ref=_JS_UNDEFINED, *_):
    from ..experiment import score_value as _score_value

    return _score_value(None if ref is _JS_UNDEFINED else ref)


def experiment_rank(entries, direction, *_):
    from ..experiment import rank as _rank

    if not isinstance(entries, list) or not all(isinstance(e, dict) for e in entries):
        raise TypeError("ts2py: rank of anything but a list of entries is outside the subset")
    return _rank(entries, direction)




def parse_json_host_depth(text, *_):
    if not isinstance(text, str):
        raise TypeError("ts2py: parseJsonHostDepth of anything but a string is outside the subset")
    try:
        value = _stdlib312().json_loads(text)
    except _json.JSONDecodeError as error:
        raise PyJSONDecodeError(str(error)) from None
    return _tagged(value)


def py_append_text(path, text, *_):
    with _pathlib.Path(path).open("a", encoding="utf-8") as handle:
        handle.write(text)
    return _JS_UNDEFINED


def py_write_text_exclusive(path, text, *_):
    with _pathlib.Path(path).open("x", encoding="utf-8") as handle:
        handle.write(text)
    return _JS_UNDEFINED


def py_write_bytes_exclusive(path, text, *_):
    with _pathlib.Path(path).open("xb") as handle:
        handle.write(text.encode("utf-8"))
    return _JS_UNDEFINED


def py_write_exclusive_synced(path, text, newlines, *_):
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
    return _pathlib.Path(path).read_bytes() == text.encode("utf-8")


def py_os_error_at(error, path, *_):
    if not isinstance(error, OSError):
        raise TypeError("ts2py: pyOSErrorAt of anything but an OSError is outside the subset")
    if error.errno is None:
        return str(error)
    winerror = getattr(error, "winerror", None)
    if winerror is not None:
        return str(OSError(error.errno, error.strerror, str(path), winerror))
    return str(OSError(error.errno, error.strerror, str(path)))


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
    }


def access_sync(path, mode=_JS_UNDEFINED, *rest):
    if rest or isinstance(mode, bool) or mode not in (1, 4):
        raise TypeError(
            "ts2py: fs.accessSync with a mode other than X_OK or R_OK is outside the subset"
        )
    target = _node_path(path, "fs.accessSync")
    _os.stat(target)
    if not _os.access(target, _os.X_OK if mode == 1 else _os.R_OK):
        raise OSError(_errno.EACCES, _os.strerror(_errno.EACCES), path)
    return _JS_UNDEFINED


def load_schema(name, *_):
    from ..assets import AssetNotFound as _AssetNotFound
    from ..assets import load_schema as _load_schema

    try:
        return _load_schema(name)
    except _AssetNotFound as error:
        if isinstance(error, _JsError):
            raise
        raise _asset_not_found(error) from None


def load_tool_asset(name, *_):
    from ..assets import AssetNotFound as _AssetNotFound
    from ..assets import load_tool_asset as _load_tool_asset

    try:
        return _load_tool_asset(name)
    except _AssetNotFound as error:
        if isinstance(error, _JsError):
            raise
        raise _asset_not_found(error) from None
    except UnicodeDecodeError as error:
        wrapped = PyUnicodeDecodeError(str(error))
        wrapped.python_error = error
        raise wrapped from None
    except ValueError as error:
        raise _JsSyntaxError(str(error)) from None


class PyJsonSchemaUnsupported(_JsError):

    _js_name = "PyJsonSchemaUnsupported"
    name = "PyJsonSchemaUnsupported"


def check_schema(schema, *_):
    import jsonschema as _jsonschema

    if isinstance(schema, dict) and set(schema) <= {"t", "v"} and "t" in schema:
        schema = _untagged(schema)
    try:
        _jsonschema.validators.validator_for(schema).check_schema(schema)
    except _jsonschema.SchemaError as error:
        raise PyJsonSchemaUnsupported(str(error)) from None
    return _JS_UNDEFINED


def experiment_spent(lines, unit_id, *_):
    from ..experiment import spent as _spent

    native = []
    for line in lines:
        if isinstance(line, dict):
            native.append({k: (v.value if type(v) is _JsBigInt else v) for k, v in line.items()})
        else:
            native.append(line)
    used = _spent(native, unit_id)
    return {k: (None if v is None else _JsBigInt(v)) for k, v in used.items()}


def py_resolve_target(path, *_):
    try:
        return str(_stdlib312().path_resolve(path))
    except (OSError, RuntimeError):
        return path




def realpath_sync(path, *rest):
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
    if rest:
        raise TypeError("ts2py: fs.realpathSync.native options are outside the subset")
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


def py_starts_with_space(s, *_):
    if type(s) is not str:
        raise TypeError("ts2py: pyStartsWithSpace of anything but a string is outside the subset")
    return s[:1].isspace()


def py_is_alpha(ch, *_):
    if type(ch) is not str:
        raise TypeError("ts2py: pyIsAlpha of anything but a string is outside the subset")
    return ch.isalpha()


def py_starts_with_alpha(s, *_):
    if type(s) is not str:
        raise TypeError("ts2py: pyStartsWithAlpha of anything but a string is outside the subset")
    return s[:1].isalpha()


def py_ends_with_alpha(s, *_):
    if type(s) is not str:
        raise TypeError("ts2py: pyEndsWithAlpha of anything but a string is outside the subset")
    return s[-1:].isalpha()


def py_has_alnum(s, *_):
    if type(s) is not str:
        raise TypeError("ts2py: pyHasAlnum of anything but a string is outside the subset")
    return any(c.isalnum() for c in s)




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




def assign_own(target, source, *_):
    if not isinstance(target, dict) or not isinstance(source, dict):
        raise TypeError("ts2py: assignOwn of anything but two plain objects is outside the subset")
    target.update(source)
    return _JS_UNDEFINED


def py_cut(s, n, *_):
    if type(s) is not str or type(n) is not int or n < 0:
        raise TypeError("ts2py: pyCut of anything but a string and a count is outside the subset")
    return s[:n]


def py_lstrip(s, *_):
    if type(s) is not str:
        raise TypeError("ts2py: pyLstrip of anything but a string is outside the subset")
    return s.lstrip()


def path_is_absolute(p, *_):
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
    if kind is not _JS_UNDEFINED and kind is not None and kind not in ("dir", "file"):
        raise TypeError("ts2py: fs.symlinkSync types other than dir/file are outside the subset")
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
        raise TypeError("ts2py: fs.readlinkSync options are outside the subset")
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




def vc_version_key(version, *_):
    key = []
    for part in version.split("."):
        if part.isascii() and part.isdigit():
            key.append((0, int(part), ""))
        else:
            key.append((1, 0, part))
    return key


def vc_compare_keys(left, right, *_):
    left, right = list(left), list(right)
    pad = (0, 0, "")
    while len(left) < len(right):
        left.append(pad)
    while len(right) < len(left):
        right.append(pad)
    if left == right:
        return 0
    return 1 if left > right else -1



UC_RECORD_KEY = "pypi"


def uc_read_record_text(path, *_):
    try:
        text = _pathlib.Path(path).read_text(encoding="utf-8-sig")
    except (FileNotFoundError, NotADirectoryError):
        return [False, None]
    except (OSError, ValueError):
        return [True, None]
    return [True, text]


_UC_DEPTH_LIMIT = 9997


def _uc_nested_deeper_than(text, limit):
    if text.count("[") + text.count("{") <= limit:
        return False
    depth = 0
    in_string = False
    escaped = False
    for c in text:
        if in_string:
            if escaped:
                escaped = False
            elif c == "\\":
                escaped = True
            elif c == '"':
                in_string = False
        elif c == '"':
            in_string = True
        elif c == "[" or c == "{":
            depth += 1
            if depth > limit:
                return True
        elif c == "]" or c == "}":
            depth -= 1
    return False


def _uc_no_constant(name):
    raise ValueError(f"{name} is not JSON")


def uc_parse_record_text(text, *_):
    if type(text) is str and _uc_nested_deeper_than(text, _UC_DEPTH_LIMIT):
        return [False, None]
    try:
        return [True, _stdlib312().json_loads(text, parse_constant=_uc_no_constant)]
    except (ValueError, RecursionError):
        return [False, None]


_UC_BOTH_STRIP = (
    "\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
    "\u2028\u2029\u202f\u205f\u3000"
)


def uc_trim_text(text, *_):
    return text.strip(_UC_BOTH_STRIP)


def uc_fill(template, values, *_):
    return template.format(**values)


def uc_update_command(*_):
    try:
        from .. import updatecheck as module
    except ImportError:
        import sys as _sys

        return f'"{_sys.executable}" -m bantamkit.mcpserver --update'
    return module.update_command()



_MR_TS = _re.compile(
    r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})\.([0-9]{3})Z$"
)
_MR_ANY = "[^\n\r\u2028\u2029]"
_MR_CALL_START = _re.compile(rf"^Calling MCP tool: ({_MR_ANY}+)$")
_MR_CALL_OK = _re.compile(rf"^Tool '({_MR_ANY}+)' completed successfully in ([0-9]+)ms$")
_MR_CALL_FAIL = _re.compile(rf"^Tool '({_MR_ANY}+)' failed after ([0-9]+)s:")
_MR_ERROR_TOOL = _re.compile(r"^Error executing tool ([a-z0-9_]{1,64}):")


def mr_read_log_text(path, *_):
    try:
        return _pathlib.Path(path).read_text(encoding="utf-8", errors="replace")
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


def mr_call_arm(message, *_):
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
    hit = _MR_ERROR_TOOL.match(error)
    return hit.group(1) if hit else None


def mr_sorted_by(items, key, *_):
    return sorted(items, key=key)


def mr_p50(values, *_):
    ordered = sorted(values)
    return ordered[(len(ordered) - 1) // 2]


def mr_duration_text(values, *_):
    return f"min={min(values)} p50={mr_p50(values)} max={max(values)}"


def mr_pair_key(a, b, *_):
    return (a, b)


def mr_number_text(n, *_):
    if type(n) is float:
        return _js_str(n)
    return f"{n}"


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


def hi_config_path(host, *_):
    return str(_hostinstall().host_config_path(host))


def hi_settings_path(*_):
    return str(_hostinstall().claude_settings_path())


def hi_read_config(path, member=_JS_UNDEFINED, within=_JS_UNDEFINED, *_):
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
    _hostinstall()._write_config(_pathlib.Path(path), _hi_untagged(data))
    return _JS_UNDEFINED


def _hi_untagged(value):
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
    try:
        return _untagged(item)
    except TypeError:
        return _hostinstall()._untag(item, {})


def hi_backup_target(path, *_):
    return str(_hostinstall()._backup_target(_pathlib.Path(path)))


def hi_backup(path, *_):
    copied = _hostinstall()._backup(_pathlib.Path(path))
    return None if copied is None else str(copied)


def hi_path_exists(path, *_):
    return bool(_stdlib312().path_exists(_pathlib.Path(path)))


def hi_claude_add(command, args, *_):
    argv = _hostinstall()._install_via_claude_cli(command, args)
    return f"claude {' '.join(argv[1:])}"


def hi_own_command(*_):
    command, extra = _hostinstall().this_command()
    return {"command": command, "args": extra}


def hi_own_hook_command(*_):
    return _hostinstall()._own_hook_command()


def hi_hook_line(command, args, *_):
    return _hostinstall().hook_command(command, args)


def hi_quoted(text, *_):
    if not isinstance(text, str):
        return repr(text)
    return f"'{_js_str(text)}'"


_HI_JS_SPACE = (
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008"
    "\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)


def hi_command_line(command, args, *_):
    return f"  command: {command} {' '.join(args)}".rstrip(_HI_JS_SPACE)


def hi_no_servers(raw, *_):
    return False


def hi_keeps_entry(trimmed, *_):
    return trimmed is not None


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


def hi_probe_settings(path, member=_JS_UNDEFINED, *_):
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
    return _os.path.join(homedir() if home is _JS_UNDEFINED else home, ".bantamkit", "mcp")


def hi_kept_cli(prefix=_JS_UNDEFINED, *_):
    root = hi_kept_prefix() if prefix is _JS_UNDEFINED else prefix
    return _os.path.join(root, "node_modules", "bantamkit-mcp", "dist", "cli.js")



_SELFUPDATE = None


def _selfupdate():
    global _SELFUPDATE
    if _SELFUPDATE is None:
        try:
            from .. import selfupdate as module
        except ImportError:
            import bantamkit.selfupdate as module
        _SELFUPDATE = module
    return _SELFUPDATE


def su_refusal(message, *_):
    return _selfupdate().UpdateRefused(message)


def su_fill(template, values, *_):
    return template.format(**values)


def su_article(word, *_):
    return _selfupdate()._article(word)


def su_route_template(shape, fallback, *_):
    return _selfupdate().ROUTES.get(shape, fallback)


def su_route_text(route, origin, installed, latest, *_):
    module = _selfupdate()
    return route.format(
        source=origin.source,
        distribution=module.DISTRIBUTION,
        latest=latest,
        article=module._article(origin.shape),
        shape=origin.shape,
    )


def su_origin_shape(origin, *_):
    return origin.shape


def su_parse_index_text(text, *_):
    try:
        return [True, _selfupdate()._stdlib312.json_loads(text)]
    except (ValueError, RecursionError):
        return [False, None]


def su_index_version(payload, *_):
    version = ""
    if isinstance(payload, dict):
        install = payload.get("install")
        first = install[0] if isinstance(install, list) and install else None
        meta = first.get("metadata") if isinstance(first, dict) else None
        if isinstance(meta, dict) and isinstance(meta.get("version"), str):
            version = uc_trim_text(meta["version"])
    return version


def su_record_update(latest, *_):
    return _selfupdate().record_update(latest)


def su_render_command(command, *_):
    return _selfupdate().shlex.join(command)


def su_printed_or_null(output, *_):
    return uc_trim_text(output) or None


def su_exited_non_zero(code, *_):
    return code != 0


def su_join_lines(lines, *_):
    return "\n".join(lines)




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

# ts2py runtime support: the JavaScript semantics the generated code leans on.
# Pure standard library. Every name starts with `_js_`, `_Js` or `_JS_`, and ts2py refuses a
# TypeScript identifier with one of those prefixes, so nothing here can be shadowed by source.
# Shipped form (J90-P2): comments are in tools/ts2py/python/ts2py/ and tools/ts2py-bantamkit/.
import base64 as _js_base64
import bisect as _js_bisect
import decimal as _js_decimal
import errno as _js_errno
import functools as _js_functools
import gc as _js_gc
import itertools as _js_itertools
import json as _js_jsonlib
import math as _js_math
import operator as _js_operator
import re as _js_re
import struct as _js_struct
import sys as _js_sys
import time as _js_time
import unicodedata as _js_unicodedata
from typing import Any as _JsAny  # noqa: F401 -- re-exported to the generated modules
from typing import ClassVar as _ClassVar
from typing import Final as _Final


def _js_late(fn):
    return fn


def _js_identity(cls):
    return cls


def _js_no_mypyc_attr(*_args, **_kwargs):
    return _js_identity


try:
    from mypy_extensions import mypyc_attr as _mypyc_attr
except ImportError:
    _mypyc_attr = _js_no_mypyc_attr  # type: ignore


class _JsUndefined:

    __slots__ = ()

    def __repr__(self):
        return "undefined"

    def __bool__(self) -> bool:
        return False


_JS_UNDEFINED: _Final = _JsUndefined()


def _js_is_nullish(value):
    return value is None or value is _JS_UNDEFINED


def _js_typeof(value):
    kind = type(value)
    if kind is str:
        return "string"
    if kind is dict or kind is list:
        return "object"
    if value is _JS_UNDEFINED:
        return "undefined"
    if value is None:
        return "object"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, str):
        return "string"
    if isinstance(value, _JsBigInt):
        return "bigint"
    if callable(value):
        return "function"
    return "object"


def _js_truthy(value):
    kind = type(value)
    if kind is bool:
        return value
    if kind is str:
        return value != ""
    if kind is int:
        return value != 0
    if kind is list or kind is dict:
        return True
    if kind is float:
        return value == value and value != 0
    if value is None or value is _JS_UNDEFINED:
        return False
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value == value and value != 0
    if isinstance(value, str):
        return value != ""
    if isinstance(value, _JsBigInt):
        return value.value != 0
    return True


def _js_or(left, right):
    return left if _js_truthy(left) else right()


def _js_and(left, right):
    return right() if _js_truthy(left) else left


def _js_coalesce(left, right):
    return right() if _js_is_nullish(left) else left


def _js_or_value(left, right):
    return left if _js_truthy(left) else right


def _js_and_value(left, right):
    return right if _js_truthy(left) else left


def _js_coalesce_value(left, right):
    return right if _js_is_nullish(left) else left


_JS_SAFE_MIN: _Final = -(2**53)
_JS_SAFE_MAX: _Final = 2**53


def _js_num(value):
    if type(value) is int and not -(2**53) <= value <= 2**53:
        try:
            return float(value)
        except OverflowError:
            return _js_math.inf if value > 0 else -_js_math.inf
    return value


def _js_strict_eq(left, right):
    kind = type(left)
    if kind is str and type(right) is str:
        return left == right
    if (
        kind is int
        and type(right) is int
        and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX
        and _JS_SAFE_MIN <= right <= _JS_SAFE_MAX
    ):
        return left == right
    if isinstance(left, bool) or isinstance(right, bool):
        return isinstance(left, bool) and isinstance(right, bool) and left == right
    if isinstance(left, (int, float)) and isinstance(right, (int, float)):
        return _js_num(left) == _js_num(right)
    if isinstance(left, str) and isinstance(right, str):
        return left == right
    if isinstance(left, _JsBigInt) and isinstance(right, _JsBigInt):
        return left.value == right.value
    return left is right


def _js_is_number(value):
    kind = type(value)
    if kind is int or kind is float:
        return True
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _js_number_is_integer(value):
    if type(value) is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:
        return True
    if not _js_is_number(value):
        return False
    value = _js_num(value)
    if isinstance(value, int):
        return True
    return _js_math.isfinite(value) and value.is_integer()


def _js_is_array(value):
    return isinstance(value, list)


def _js_num_str(value):
    value = _js_num(value)
    if isinstance(value, int):
        return str(value)
    if value != value:
        return "NaN"
    if value == _js_math.inf:
        return "Infinity"
    if value == -_js_math.inf:
        return "-Infinity"
    if value == 0:
        return "0"
    if value < 0:
        return "-" + _js_num_str(-value)
    text = repr(value)
    mantissa, _, exponent = text.partition("e")
    whole, _, fraction = mantissa.partition(".")
    raw = whole + fraction
    stripped = raw.lstrip("0")
    point = len(whole) + (int(exponent) if exponent else 0) - (len(raw) - len(stripped))
    digits = stripped.rstrip("0")
    k = len(digits)
    if k <= point <= 21:
        return digits + "0" * (point - k)
    if 0 < point <= 21:
        return digits[:point] + "." + digits[point:]
    if -6 < point <= 0:
        return "0." + "0" * (-point) + digits
    power = point - 1
    sign = "+" if power >= 0 else "-"
    head = digits if k == 1 else digits[0] + "." + digits[1:]
    return head + "e" + sign + str(abs(power))


def _js_str(value):
    if isinstance(value, str):
        return value
    if type(value) is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:
        return str(value)
    if value is None:
        return "null"
    if value is _JS_UNDEFINED:
        return "undefined"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return _js_num_str(value)
    if isinstance(value, list):
        return _js_from_units(
            ",".join("" if _js_is_nullish(item) else _js_str(item) for item in value)
        )
    if isinstance(value, _JsBigInt):
        return str(value.value)
    if isinstance(value, _JS_OBJECT_CLASS):
        return _js_object_to_string(value)
    if isinstance(value, _JsMap):
        return "[object Map]"
    if isinstance(value, _JsSet):
        return "[object Set]"
    if isinstance(value, dict):
        return "[object Object]"
    raise TypeError(f"ts2py: String() of {type(value).__name__} is outside the subset")


def _js_add(left, right):
    if (
        type(left) is int
        and type(right) is int
        and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX
        and _JS_SAFE_MIN <= right <= _JS_SAFE_MAX
    ):
        return _js_num(left + right)
    if type(left) is float and type(right) is float:
        return left + right
    if type(left) is _JsBigInt and type(right) is _JsBigInt:
        return _JsBigInt(left.value + right.value)
    if isinstance(left, str) or isinstance(right, str):
        return _js_cat(_js_str(left), _js_str(right))
    if _js_is_number(left) and _js_is_number(right):
        return _js_num(_js_num(left) + _js_num(right))
    if isinstance(left, _JsBigInt) or isinstance(right, _JsBigInt):
        a, b = _js_bigint_operands(left, right)
        return _JsBigInt(a + b)
    raise TypeError("ts2py: + on non-number, non-string operands is outside the subset")


_JS_WHITESPACE: _Final = (
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
    "\u2028\u2029\u202f\u205f\u3000\ufeff"
)
_JS_DECIMAL: _Final = _js_re.compile(
    r"[+-]?(?:Infinity|(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)\Z", _js_re.ASCII
)
_JS_RADIX: _Final = _js_re.compile(r"0(?:[xX][0-9a-fA-F]+|[oO][0-7]+|[bB][01]+)\Z", _js_re.ASCII)


def _js_to_number(value):
    if _js_is_number(value):
        return _js_num(value)
    if isinstance(value, _JsBigInt):
        raise _JsTypeError("Cannot convert a BigInt value to a number")
    if value is _JS_UNDEFINED:
        return _js_math.nan
    if value is None:
        return 0
    if isinstance(value, bool):
        return int(value)
    text = value.strip(_JS_WHITESPACE)
    if text == "":
        return 0
    if _JS_RADIX.match(text):
        return _js_num(int(text[2:], {"x": 16, "o": 8, "b": 2}[text[1].lower()]))
    if _JS_DECIMAL.match(text):
        if text.lstrip("+-") == "Infinity":
            return -_js_math.inf if text[0] == "-" else _js_math.inf
        return float(text)
    return _js_math.nan


def _js_to_primitive(value):
    if (
        value is None
        or value is _JS_UNDEFINED
        or isinstance(value, (bool, int, float, str, _JsBigInt))
    ):
        return value
    return _js_str(value)


def _js_less(left, right):
    if (
        type(left) is int
        and type(right) is int
        and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX
        and _JS_SAFE_MIN <= right <= _JS_SAFE_MAX
    ):
        return left < right
    kind_l, kind_r = type(left), type(right)
    if (kind_l is float or kind_l is int and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX) and (
        kind_r is float or kind_r is int and _JS_SAFE_MIN <= right <= _JS_SAFE_MAX
    ):
        if left != left or right != right:
            return None
        return left < right
    left, right = _js_to_primitive(left), _js_to_primitive(right)
    if isinstance(left, str) and isinstance(right, str):
        if left.isascii() and right.isascii():
            return left < right
        return _js_utf16(left) < _js_utf16(right)
    if isinstance(left, _JsBigInt) or isinstance(right, _JsBigInt):
        return _js_bigint_less(left, right)
    left, right = _js_to_number(left), _js_to_number(right)
    if left != left or right != right:
        return None
    return left < right


def _js_lt(left, right):
    if (
        type(left) is int
        and type(right) is int
        and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX
        and _JS_SAFE_MIN <= right <= _JS_SAFE_MAX
    ):
        return left < right
    return _js_less(left, right) is True


def _js_gt(left, right):
    if (
        type(left) is int
        and type(right) is int
        and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX
        and _JS_SAFE_MIN <= right <= _JS_SAFE_MAX
    ):
        return left > right
    return _js_less(right, left) is True


def _js_le(left, right):
    if (
        type(left) is int
        and type(right) is int
        and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX
        and _JS_SAFE_MIN <= right <= _JS_SAFE_MAX
    ):
        return left <= right
    return _js_less(right, left) is False


def _js_ge(left, right):
    if (
        type(left) is int
        and type(right) is int
        and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX
        and _JS_SAFE_MIN <= right <= _JS_SAFE_MAX
    ):
        return left >= right
    kind_l, kind_r = type(left), type(right)
    if (kind_l is float or kind_l is int and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX) and (
        kind_r is float or kind_r is int and _JS_SAFE_MIN <= right <= _JS_SAFE_MAX
    ):
        return left >= right
    return _js_less(left, right) is False


def _js_index_key(key):
    if isinstance(key, bool):
        return None
    if isinstance(key, int):
        return key
    if isinstance(key, float) and key.is_integer():
        return int(key)
    if isinstance(key, str) and key.isascii() and key.isdigit() and (key == "0" or key[0] != "0"):
        return int(key)
    return None


def _js_get(obj, key):
    if type(obj) is dict and type(key) is str:
        value = obj.get(key, _JS_UNDEFINED)
        if value is _JS_UNDEFINED and key in _JS_OBJECT_PROTO_NAMES and key not in obj:
            raise _js_inherited(key)
        return value
    if type(key) is int:
        if type(obj) is str:
            units = obj if obj.isascii() else _js_code_units(obj)
            return units[key] if 0 <= key < len(units) else _JS_UNDEFINED
        if isinstance(obj, list):
            return obj[key] if 0 <= key < len(obj) else _JS_UNDEFINED
    if isinstance(obj, dict):
        if not isinstance(key, str):
            key = _js_str(key)
        value = obj.get(key, _JS_UNDEFINED)
        if value is _JS_UNDEFINED and key in _JS_OBJECT_PROTO_NAMES and key not in obj:
            raise _js_inherited(key)
        return value
    if isinstance(obj, str):
        if key == "length" and isinstance(key, str):
            return _js_len(obj)
        index = _js_index_key(key)
        if index is None:
            if key in _JS_STRING_METHODS:
                raise _js_method_value(key)
            return _JS_UNDEFINED
        units = _js_code_units(obj)
        return units[index] if 0 <= index < len(units) else _JS_UNDEFINED
    if isinstance(obj, list):
        if key == "length" and isinstance(key, str):
            return _js_len(obj)
        index = _js_index_key(key)
        if index is not None and 0 <= index < len(obj):
            return obj[index]
        if key in ("index", "input") and isinstance(obj, _JS_MATCH_ARRAY_CLASS):
            return getattr(obj, key)
        if key in _JS_ARRAY_METHODS:
            raise _js_method_value(key)
        return _JS_UNDEFINED
    if obj is None or obj is _JS_UNDEFINED:
        raise _JsTypeError(f"Cannot read properties of {_js_str(obj)} (reading '{_js_str(key)}')")
    if isinstance(obj, _JS_BYTES):
        if key == "length":
            return len(obj)
        index = _js_index_key(key)
        if index is not None:
            return obj[index] if 0 <= index < len(obj) else _JS_UNDEFINED
        raise TypeError(f"ts2py: reading {key!r} of a Buffer is outside the subset")
    if isinstance(obj, BaseException) and not isinstance(obj, _JS_OBJECT_CLASS):
        if key == "code":
            errno = getattr(obj, "errno", None) if isinstance(obj, OSError) else None
            name = _js_errno.errorcode.get(errno) if isinstance(errno, int) else None
            return _JS_UNDEFINED if name is None else name
        raise TypeError(
            f"ts2py: reading {_js_str(key)!r} of a Python exception is outside the subset"
        )
    if isinstance(obj, (_JsMap, _JsSet)) and key == "size":
        return len(obj)
    if isinstance(obj, _JS_OBJECT_CLASS):
        return _js_object_get(obj, key if isinstance(key, str) else _js_str(key))
    if isinstance(key, str) and key in _js_methods_of(obj):
        raise _js_method_value(key)
    if isinstance(key, str):
        if isinstance(obj, (_js_re.Pattern, _JsGlobalRegExp)):
            if key in _JS_REGEXP_PROPS:
                raise TypeError(
                    f"ts2py: reading {key!r} of a regular expression is outside the subset"
                )
        elif callable(obj) and key in _JS_FUNCTION_PROPS:
            raise TypeError(f"ts2py: reading {key!r} of a function is outside the subset")
    if not _js_is_subset_leaf(obj):
        raise _js_python_object(obj, f"reading {_js_str(key)!r} of")
    return _JS_UNDEFINED


_JS_FUNCTION_PROPS: _Final = frozenset(
    {"name", "length", "prototype", "caller", "arguments", "call", "apply", "bind"}
)
_JS_REGEXP_PROPS: _Final = frozenset(
    {
        "source",
        "flags",
        "global",
        "ignoreCase",
        "multiline",
        "sticky",
        "unicode",
        "unicodeSets",
        "dotAll",
        "hasIndices",
        "lastIndex",
    }
)


def _js_put(obj, key, value):
    if type(obj) is list:
        if type(key) is int and 0 <= key < len(obj):
            obj[key] = value
            return
        index = _js_index_key(key)
        canonical = index is not None and _js_str(index) == _js_str(key)
        if canonical and -1 < index < 2**32 - 1:
            if index < len(obj):
                obj[index] = value
                return
            if index == len(obj):
                obj.append(value)
                return
            raise TypeError("ts2py: an array write past its end (a hole) is outside the subset")
        raise TypeError("ts2py: a property write on an array is outside the subset")
    key = key if isinstance(key, str) else _js_str(key)
    if isinstance(obj, _JS_OBJECT_CLASS):
        if key.startswith("_") or key in _JS_OBJECT_PROTO_NAMES:
            raise TypeError(f"ts2py: assigning {key!r} on an instance is outside the subset")
        setattr(obj, key, value)
        return
    if not isinstance(obj, dict):
        raise TypeError("ts2py: property assignment on a non-object is outside the subset")
    if key == "__proto__":
        raise TypeError("ts2py: assigning __proto__ is outside the subset")
    obj[key] = value


def _js_delete(obj, key):
    if isinstance(obj, dict):
        obj.pop(key if isinstance(key, str) else _js_str(key), None)
        return True
    if obj is None or obj is _JS_UNDEFINED:
        raise _JsTypeError("Cannot convert undefined or null to object")
    raise TypeError("ts2py: delete on anything but a plain object is outside the subset")


def _js_len(value):
    if type(value) is list:
        return len(value)
    if isinstance(value, str):
        return len(value) if value.isascii() else len(_js_code_units(value))
    if isinstance(value, (list, _JS_BYTES)):
        return len(value)
    return _js_get(value, "length")




def _js_is_double(value):
    kind = type(value)
    return kind is float or (kind is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX)


def _js_str_len(text):
    return len(text) if text.isascii() else len(_js_code_units(text))


def _js_str_at(text, key):
    if type(key) is int:
        units = text if text.isascii() else _js_code_units(text)
        return units[key] if 0 <= key < len(units) else _JS_UNDEFINED
    return _js_get(text, key)


def _js_units_at(units, text, key):
    if type(key) is int:
        return units[key] if 0 <= key < len(units) else _JS_UNDEFINED
    return _js_get(text, key)


def _js_units_index_of(units, search, position=0):
    if type(position) is int:
        return units.find(search, min(max(position, 0), len(units)))
    return units.find(search, int(min(max(_js_to_integer(position), 0), len(units))))


def _js_units_slice(units, start=_JS_UNDEFINED, end=_JS_UNDEFINED):
    length = len(units)
    if type(start) is int and (end is _JS_UNDEFINED or type(end) is int):
        lo = max(length + start, 0) if start < 0 else min(start, length)
        if end is _JS_UNDEFINED:
            hi = length
        else:
            hi = max(length + end, 0) if end < 0 else min(end, length)
    else:
        lo = _js_slice_bound(start, length, 0)
        hi = _js_slice_bound(end, length, length)
    return _js_from_units(units[lo:hi])


def _js_list_join(items, separator):
    try:
        joined = separator.join(items)
    except TypeError:
        return _js_m_join(items, separator)
    return _js_from_units(joined)


def _js_re_exec(pattern, text):
    if not text.isascii():
        return _js_m_exec(pattern, text)
    match = pattern.search(text)
    if match is None:
        return None
    out = _JsMatchArray((match.group(0), *match.groups(_JS_UNDEFINED)))
    out.index = match.start()
    out.input = text
    return out


def _js_re_replace(text, pattern, replacement):
    units = text if text.isascii() else _js_code_units(text)
    return _js_from_units(pattern.sub(replacement, units, count=1))


def _js_list_at(items, key):
    if type(key) is int:
        return items[key] if 0 <= key < len(items) else _JS_UNDEFINED
    return _js_get(items, key)


def _js_str_includes(text, search):
    if text.isascii() and search.isascii():
        return search in text
    return _js_code_units(search) in _js_code_units(text)


def _js_str_starts_with(text, prefix):
    if text.isascii() and prefix.isascii():
        return text.startswith(prefix)
    return _js_code_units(text).startswith(_js_code_units(prefix))


def _js_str_index_of(text, search, position=0):
    if type(position) is int and text.isascii() and search.isascii():
        return text.find(search, min(max(position, 0), len(text)))
    return _js_m_indexOf(text, search, position)


def _js_str_slice(text, start=_JS_UNDEFINED, end=_JS_UNDEFINED):
    if (
        text.isascii()
        and type(start) is int
        and (end is _JS_UNDEFINED or type(end) is int)
    ):
        length = len(text)
        lo = max(length + start, 0) if start < 0 else min(start, length)
        if end is _JS_UNDEFINED:
            hi = length
        else:
            hi = max(length + end, 0) if end < 0 else min(end, length)
        return text[lo:hi]
    return _js_m_slice(text, start, end)


def _js_size(value):
    if isinstance(value, (_JsMap, _JsSet)):
        return len(value)
    return _js_get(value, "size")


def _js_key(key):
    kind = type(key)
    if kind is str or (kind is int and _JS_SAFE_MIN <= key <= _JS_SAFE_MAX):
        return key
    if kind is float:
        if key != key:
            return (_JsMap, "NaN")
        if key == 0.0 and _js_math.copysign(1.0, key) < 0.0:
            return 0
        return key
    if isinstance(key, bool):
        return (_JsMap, key)
    if isinstance(key, float) and key != key:
        return (_JsMap, "NaN")
    if isinstance(key, int):
        return _js_num(key)
    if isinstance(key, (list, dict)):
        return (_JsSet, id(key))
    return key


@_mypyc_attr(allow_interpreted_subclasses=True)
class _JsMap:

    __slots__ = ("_entries", "_keys")

    def __init__(self, entries=None):
        self._entries = {}
        self._keys = None
        if (
            type(entries) is list
            and entries
            and set(map(type, entries)) == _JS_LIST_ONLY
            and min(map(len, entries)) >= 2
        ):
            keys = list(map(_js_item0, entries))
            if set(map(type, keys)) == _JS_STR_ONLY:
                self._entries = dict(zip(keys, map(_js_item1, entries), strict=False))
                return
        if entries is not None and entries is not _JS_UNDEFINED:
            held = self._entries
            for entry in entries:
                if type(entry) is list and len(entry) >= 2 and type(entry[0]) is str:
                    held[entry[0]] = entry[1]
                else:
                    self.set(_js_get(entry, 0), _js_get(entry, 1))

    def has(self, key):
        return _js_key(key) in self._entries

    def get(self, key):
        return self._entries.get(_js_key(key), _JS_UNDEFINED)

    def _settle(self):
        entries = self._entries
        keys = _js_own_keys(entries)
        self._entries = dict(zip(keys, map(entries.__getitem__, keys), strict=False))
        self._keys = None

    def set(self, key, value):
        if self._keys is _JS_REORDER:
            self._settle()
        tag = _js_key(key)
        entries = self._entries
        if tag is not key and type(tag) is int:
            key = tag
        elif tag is not key and tag not in entries:
            if self._keys is None:
                self._keys = {}
            self._keys[tag] = key
        entries[tag] = value
        return self

    def delete(self, key):
        if self._keys is _JS_REORDER:
            self._settle()
        tag = _js_key(key)
        if self._keys is not None:
            self._keys.pop(tag, None)
        return self._entries.pop(tag, _JS_ABSENT) is not _JS_ABSENT

    def __len__(self):
        return len(self._entries)

    def __iter__(self):
        if self._keys is _JS_REORDER:
            self._settle()
        entries = self._entries
        keys = self._keys
        for tag in list(entries):
            value = entries.get(tag, _JS_ABSENT)
            if value is not _JS_ABSENT:
                yield [tag if keys is None else keys.get(tag, tag), value]


_JS_ABSENT: _Final = object()
_JS_REORDER: _Final = object()


class _JsSet:

    __slots__ = ("_items",)

    def __init__(self, items=None):
        self._items = {}
        if type(items) is list and set(map(type, items)) <= _JS_STR_ONLY:
            self._items = dict(zip(items, items, strict=True))
            return
        if items is not None and items is not _JS_UNDEFINED:
            for item in items:
                self.add(item)

    def has(self, item):
        return _js_key(item) in self._items

    def add(self, item):
        tag = _js_key(item)
        self._items.setdefault(tag, tag if tag is not item and type(tag) is int else item)
        return self

    def delete(self, item):
        tag = _js_key(item)
        if tag in self._items:
            del self._items[tag]
            return True
        return False

    def __len__(self):
        return len(self._items)

    def __iter__(self):
        items = self._items
        for tag in list(items):
            if tag in items:
                yield items[tag]


def _js_outside(method, receiver):
    return TypeError(f"ts2py: .{method}() on {type(receiver).__name__} is outside the subset")


def _js_m_has(receiver, key):
    if type(key) is str or (type(key) is int and _JS_SAFE_MIN <= key <= _JS_SAFE_MAX):
        kind = type(receiver)
        if kind is _JsMap:
            return key in receiver._entries
        if kind is _JsSet:
            return key in receiver._items
    if isinstance(receiver, (_JsMap, _JsSet)):
        return receiver.has(key)
    raise _js_outside("has", receiver)


def _js_m_delete(receiver, key):
    if isinstance(receiver, (_JsMap, _JsSet)):
        return receiver.delete(key)
    raise _js_outside("delete", receiver)


def _js_m_get(receiver, key):
    if type(receiver) is _JsMap and (
        type(key) is str or (type(key) is int and _JS_SAFE_MIN <= key <= _JS_SAFE_MAX)
    ):
        return receiver._entries.get(key, _JS_UNDEFINED)
    if isinstance(receiver, _JsMap):
        return receiver.get(key)
    raise _js_outside("get", receiver)


def _js_m_set(receiver, key, value):
    if (
        type(receiver) is _JsMap
        and (type(key) is str or (type(key) is int and _JS_SAFE_MIN <= key <= _JS_SAFE_MAX))
        and receiver._keys is None
    ):
        receiver._entries[key] = value
        return receiver
    if isinstance(receiver, _JsMap):
        return receiver.set(key, value)
    raise _js_outside("set", receiver)


def _js_m_add(receiver, item):
    if type(receiver) is _JsSet and type(item) is str:
        receiver._items.setdefault(item, item)
        return receiver
    if isinstance(receiver, _JsSet):
        return receiver.add(item)
    raise _js_outside("add", receiver)


def _js_same_value_zero(left, right):
    if isinstance(left, float) and isinstance(right, float) and left != left and right != right:
        return True
    return _js_strict_eq(left, right)


def _js_m_includes(receiver, item):
    if isinstance(receiver, _JS_BYTES):
        return _js_buffer_index_of(receiver, item, _JS_UNDEFINED) != -1
    if isinstance(receiver, str):
        needle = _js_str(item)
        if receiver.isascii() and needle.isascii():
            return needle in receiver
        return _js_code_units(needle) in _js_code_units(receiver)
    if isinstance(receiver, list):
        if type(item) is str:
            for element in receiver:
                if isinstance(element, str) and element == item:
                    return True
            return False
        return any(_js_same_value_zero(element, item) for element in receiver)
    raise _js_outside("includes", receiver)


def _js_m_startsWith(receiver, prefix, position=_JS_UNDEFINED):
    if isinstance(receiver, str):
        prefix = _js_str(prefix)
        if position is _JS_UNDEFINED:
            if receiver.isascii() and prefix.isascii():
                return receiver.startswith(prefix)
            return _js_code_units(receiver).startswith(_js_code_units(prefix))
        units = _js_code_units(receiver)
        return units.startswith(_js_code_units(prefix), _js_clamp_position(position, len(units)))
    raise _js_outside("startsWith", receiver)


def _js_clamp_position(position, length):
    if type(position) is int:
        return 0 if position < 0 else (length if position > length else position)
    if isinstance(position, _JsBigInt):
        raise _JsTypeError("Cannot convert a BigInt value to a number")
    n = _js_to_integer(position)
    return 0 if n < 0 else (length if n > length else int(n))


def _js_split_len(receiver, separator):
    if type(receiver) is str and type(separator) is str and separator:
        if separator.isascii():
            return receiver.count(separator) + 1
        return _js_code_units(receiver).count(_js_code_units(separator)) + 1
    return len(_js_m_split(receiver, separator))


def _js_m_split(receiver, separator):
    if type(receiver) is str and type(separator) is str and separator and separator.isascii():
        if receiver.isascii():
            return receiver.split(separator)
        try:
            receiver.encode("utf-8")
        except UnicodeEncodeError:
            pass
        else:
            return receiver.split(separator)
    if isinstance(receiver, str) and isinstance(separator, (_js_re.Pattern, _JsGlobalRegExp)):
        return _js_split_regex(receiver, separator)
    if isinstance(receiver, str) and isinstance(separator, str):
        if receiver.isascii() and separator.isascii():
            return list(receiver) if separator == "" else receiver.split(separator)
        if separator and separator.isascii() and _js_lacks_surrogate(receiver):
            return receiver.split(separator)
        units = _js_code_units(receiver)
        if separator == "":
            return list(units)
        parts = units.split(_js_code_units(separator))
        if _js_lacks_surrogate(units):
            return parts
        return [_js_from_units(part) for part in parts]
    raise _js_outside("split", receiver)


def _js_split_regex(text, separator):
    pattern = separator.pattern if isinstance(separator, _JsGlobalRegExp) else separator
    units = _js_code_units(text)
    size = len(units)
    if size == 0:
        return [] if pattern.match(units, 0) is not None else [text]
    out = []
    p = q = 0
    while q < size:
        m = pattern.search(units, q)
        if m is None or m.start() >= size:
            break
        q = m.start()
        e = min(m.end(), size)
        if e == p:
            q += 1
            continue
        out.append(_js_from_units(units[p:q]))
        out.extend(_JS_UNDEFINED if g is None else _js_from_units(g) for g in m.groups())
        p = q = e
    out.append(_js_from_units(units[p:]))
    return out


_JS_UNITS: dict = {}
_JS_UNITS_ENTRIES: _Final = 512
_JS_UNITS_LONGEST: _Final = 1 << 16


def _js_code_units(text):
    held = _JS_UNITS_LAST[0]
    if text is held[0]:
        return held[1]
    if text.isascii():
        return text
    if len(text) > _JS_UNITS_LONGEST:
        units = _js_code_units_of(text)
        _JS_UNITS_LAST[0] = (text, units)
        return units
    units = _JS_UNITS.get(text)
    if units is None:
        units = _js_code_units_of(text)
        if len(_JS_UNITS) >= _JS_UNITS_ENTRIES:
            _JS_UNITS.clear()
        _JS_UNITS[text] = units
    return units


_JS_UNITS_LAST: _Final = [(None, "")]


def _js_code_units_of(text):
    if _JS_STR_WIDTH is not None:
        if _js_sys.getsizeof(text) - _JS_STR_WIDTH < 4 * (len(text) + 1):
            return text
    elif max(text) < "\U00010000":
        return text
    return _JS_ASTRAL.sub(_js_surrogates, text)


def _js_surrogates(match):
    code = ord(match.group()) - 0x10000
    return chr(0xD800 + (code >> 10)) + chr(0xDC00 + (code & 0x3FF))


_JS_ASTRAL: _Final = _js_re.compile("[\U00010000-\U0010FFFF]")


def _js_str_width():
    try:
        if _js_sys.implementation.name != "cpython":
            return None
        head = _js_sys.getsizeof("".join(["\u0100", "\u0101", "\u0102"])) - 2 * 4
        samples = (
            ("".join(["\x80", "\x81", "\xff"]), 1),
            ("".join(["\u0100", "\uffff", "\x80", "a"]), 2),
            ("".join(["\U00010000", "\u0100"]), 4),
            ("".join(["a", "\U0010ffff", "b", "c"]), 4),
        )
        for sample, width in samples:
            if _js_sys.getsizeof(sample) - head != width * (len(sample) + 1):
                return None
        return head
    except (AttributeError, TypeError, ValueError):
        return None


_JS_STR_WIDTH: _Final = _js_str_width()


def _js_m_test(receiver, text):
    if isinstance(receiver, _js_re.Pattern):
        return receiver.search(_js_code_units(_js_str(text))) is not None
    raise _js_outside("test", receiver)


def _js_array(method, receiver):
    if not isinstance(receiver, list):
        raise _js_outside(method, receiver)
    return receiver


def _js_m_every(receiver, callback):
    items = _js_array("every", receiver)
    return all(_js_truthy(callback(item, index, items)) for index, item in enumerate(items))


def _js_every_integer(receiver):
    items = _js_array("every", receiver)
    if set(map(type, items)) <= _JS_INT_ONLY:
        return True
    return all(_js_number_is_integer(item) for item in items)


def _js_every_string(receiver):
    items = _js_array("every", receiver)
    if len(items) < 8:
        for item in items:
            if type(item) is not str:
                break
        else:
            return True
    if set(map(type, items)) <= _JS_STR_ONLY:
        return True
    return all(_js_typeof(item) == "string" for item in items)


_JS_INT_ONLY: _Final = frozenset({int})
_JS_LIST_ONLY: _Final = frozenset({list})
_js_item0 = _js_operator.itemgetter(0)
_js_item1 = _js_operator.itemgetter(1)
_JS_STR_ONLY: _Final = frozenset({str})


def _js_m_some(receiver, callback):
    items = _js_array("some", receiver)
    return any(_js_truthy(callback(item, index, items)) for index, item in enumerate(items))


def _js_m_find(receiver, callback):
    items = _js_array("find", receiver)
    for index, item in enumerate(items):
        if _js_truthy(callback(item, index, items)):
            return item
    return _JS_UNDEFINED


def _js_m_map(receiver, callback):
    items = _js_array("map", receiver)
    return [callback(item, index, items) for index, item in enumerate(items)]


def _js_m_flatMap(receiver, callback):
    items = _js_array("flatMap", receiver)
    out = []
    length = len(items)
    index = 0
    while index < length:
        if index < len(items):
            value = callback(items[index], index, items)
            if type(value) is list:
                out.extend(value)
            else:
                out.append(value)
        index += 1
    return out


def _js_m_push(receiver, *items):
    if type(receiver) is list:
        receiver.extend(items)
        return len(receiver)
    _js_array("push", receiver).extend(items)
    return len(receiver)


def _js_slice_bound(value, length, default):
    if value is _JS_UNDEFINED:
        return default
    if type(value) is not int:
        value = _js_to_integer(value)
        if value in (_js_math.inf, -_js_math.inf):
            return length if value > 0 else 0
    if value < 0:
        return max(length + value, 0)
    return min(value, length)


def _js_m_slice(receiver, start=_JS_UNDEFINED, end=_JS_UNDEFINED):
    if type(receiver) is str and type(start) is int and (end is _JS_UNDEFINED or type(end) is int):
        ascii_ = receiver.isascii()
        units = receiver if ascii_ else _js_code_units(receiver)
        length = len(units)
        lo = max(length + start, 0) if start < 0 else min(start, length)
        if end is _JS_UNDEFINED:
            hi = length
        else:
            hi = max(length + end, 0) if end < 0 else min(end, length)
        return units[lo:hi] if ascii_ else _js_from_units(units[lo:hi])
    if type(receiver) is list and type(start) is int and (end is _JS_UNDEFINED or type(end) is int):
        return receiver[start:] if end is _JS_UNDEFINED else receiver[start:end]
    if isinstance(receiver, str):
        units = _js_code_units(receiver)
        length = len(units)
        return _js_from_units(
            units[_js_slice_bound(start, length, 0) : _js_slice_bound(end, length, length)]
        )
    items = _js_array("slice", receiver)
    length = len(items)
    return items[_js_slice_bound(start, length, 0) : _js_slice_bound(end, length, length)]


def _js_m_join(receiver, separator=_JS_UNDEFINED):
    items = _js_array("join", receiver)
    glue = "," if separator is _JS_UNDEFINED else _js_str(separator)
    return _js_from_units(
        glue.join("" if _js_is_nullish(item) else _js_str(item) for item in items)
    )


def _js_m_entries(receiver):
    if isinstance(receiver, list):
        return [[index, item] for index, item in enumerate(receiver)]
    if isinstance(receiver, _JsMap):
        return list(receiver)
    raise _js_outside("entries", receiver)


def _js_utf16(text):
    return text.encode("utf-16-be", "surrogatepass")


def _js_sorted_keys(value, compare):
    if type(value) is dict and set(map(type, value)) <= _JS_STR_ONLY:
        return sorted(value)
    return _js_m_sort(_js_object_keys(value), compare)


def _js_m_sort(receiver, compare=_JS_UNDEFINED):
    items = _js_array("sort", receiver)
    present = [item for item in items if item is not _JS_UNDEFINED]
    missing = len(items) - len(present)
    if compare is _JS_UNDEFINED:
        present.sort(key=lambda item: _js_utf16(_js_str(item)))
    elif getattr(compare, "_js_codepoint_order", False) and all(type(x) is str for x in present):
        present.sort()
    else:

        def order(left, right):
            result = compare(left, right)
            if isinstance(result, bool):
                result = int(result)
            if not _js_is_number(result) or result != result:
                return 0
            return result

        _js_v8_timsort(present, order)
    items[:] = present + [_JS_UNDEFINED] * missing
    return items


def _js_json_quote(text):
    if text.isascii() or _js_lacks_surrogate(text):
        return _js_json_encode_basestring(text)
    out = ['"']
    for char in text:
        code = ord(char)
        if char == '"':
            out.append('\\"')
        elif char == "\\":
            out.append("\\\\")
        elif char == "\b":
            out.append("\\b")
        elif char == "\f":
            out.append("\\f")
        elif char == "\n":
            out.append("\\n")
        elif char == "\r":
            out.append("\\r")
        elif char == "\t":
            out.append("\\t")
        elif code < 0x20 or 0xD800 <= code <= 0xDFFF:
            out.append(f"\\u{code:04x}")
        else:
            out.append(char)
    out.append('"')
    return "".join(out)


def _js_own_keys(obj):
    keys = list(obj)
    if not set(map(type, keys)) <= _JS_STR_ONLY:
        keys = [key if isinstance(key, str) else _js_str(key) for key in keys]
    indices = list(filter(str.isascii, filter(str.isdigit, keys)))
    if not indices:
        return keys
    indices.sort()
    cut = _js_bisect.bisect_left(indices, "1")
    indices = (["0"] if cut and indices[0] == "0" else []) + indices[cut:]
    if indices and max(map(len, indices)) > 9:
        indices = [key for key in indices if int(key) < 2**32 - 1]
    indices.sort(key=len)
    chosen = set(indices)
    return indices + list(_js_itertools.filterfalse(chosen.__contains__, keys))


def _js_json(value):
    if value is None:
        return "null"
    if value is _JS_UNDEFINED or callable(value):
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        value = _js_num(value)
        if isinstance(value, float) and not _js_math.isfinite(value):
            return "null"
        return _js_num_str(value)
    if isinstance(value, str):
        return _js_json_quote(value)
    if isinstance(value, list):
        parts = [_js_json(item) for item in value]
        return "[" + ",".join("null" if part is None else part for part in parts) + "]"
    if isinstance(value, (_JsMap, _JsSet)):
        return "{}"
    if isinstance(value, dict):
        lookup = {key if isinstance(key, str) else _js_str(key): key for key in value}
        parts = []
        for key in _js_own_keys(value):
            part = _js_json(value[lookup[key]])
            if part is not None:
                parts.append(_js_json_quote(key) + ":" + part)
        return "{" + ",".join(parts) + "}"
    raise TypeError(f"ts2py: JSON.stringify of {type(value).__name__} is outside the subset")


_JS_JSON_PLAIN: _Final = frozenset({str, bool, type(None), int, list})


def _js_json_plain(values):
    for _ in range(64):
        kinds = set(map(type, values))
        if not kinds <= _JS_JSON_PLAIN:
            return False
        if int in kinds:
            ints = values if kinds == _JS_INT_ONLY else [v for v in values if type(v) is int]
            if not (_JS_SAFE_MIN <= min(ints) and max(ints) <= _JS_SAFE_MAX):
                return False
        if list not in kinds:
            return True
        lists = [v for v in values if type(v) is list]
        if len(set(map(id, lists))) != len(lists):
            return False
        values = list(_js_itertools.chain.from_iterable(lists))
    return False


_JS_JSON_ENCODER: _Final = _js_jsonlib.JSONEncoder(ensure_ascii=False, separators=(",", ":"))
_js_json_encode_basestring: _Final = _js_jsonlib.encoder.encode_basestring


def _js_json_stringify(value):
    if type(value) is list and _js_json_plain(value):
        text = _JS_JSON_ENCODER.encode(value)
        try:
            text.encode("utf-8")
        except UnicodeEncodeError:
            pass
        else:
            return text
    text = _js_json(value)
    return _JS_UNDEFINED if text is None else text



_JS_SURROGATE: _Final = _js_re.compile("[\\ud800-\\udfff]")
_JS_LEAD_MIN: _Final = chr(0xD800)
_JS_LEAD_MAX: _Final = chr(0xDBFF)
_JS_TRAIL_MIN: _Final = chr(0xDC00)
_JS_TRAIL_MAX: _Final = chr(0xDFFF)


def _js_lacks_surrogate(text):
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def _js_from_units(text):
    if text.isascii() or _js_lacks_surrogate(text):
        return text
    return text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "surrogatepass")


def _js_cat(left, right):
    if (
        left
        and right
        and _JS_LEAD_MIN <= left[-1] <= _JS_LEAD_MAX
        and _JS_TRAIL_MIN <= right[0] <= _JS_TRAIL_MAX
    ):
        return _js_from_units(left + right)
    return left + right


def _js_to_integer(value):
    value = _js_to_number(_js_to_primitive(value))
    if value != value:
        return 0
    if value in (_js_math.inf, -_js_math.inf):
        return value
    return int(value)


def _js_m_codePointAt(receiver, position=_JS_UNDEFINED):
    if not isinstance(receiver, str):
        raise _js_outside("codePointAt", receiver)
    units = _js_code_units(receiver)
    if type(position) is int and _JS_SAFE_MIN <= position <= _JS_SAFE_MAX:
        index = position
    else:
        index = _js_to_integer(position)
    if not 0 <= index < len(units):
        return _JS_UNDEFINED
    first = ord(units[index])
    if 0xD800 <= first <= 0xDBFF and index + 1 < len(units):
        second = ord(units[index + 1])
        if 0xDC00 <= second <= 0xDFFF:
            return 0x10000 + ((first - 0xD800) << 10) + (second - 0xDC00)
    return first


def _js_from_code_point(*points):
    out = []
    for point in points:
        if type(point) is int and 0 <= point <= 0x10FFFF:
            out.append(chr(point))
            continue
        number = _js_to_number(_js_to_primitive(point))
        if not (
            _js_is_number(number)
            and number == number
            and number not in (_js_math.inf, -_js_math.inf)
            and number == int(number)
            and 0 <= number <= 0x10FFFF
        ):
            raise _JsRangeError(f"Invalid code point {_js_str(number)}")
        out.append(chr(int(number)))
    return _js_from_units("".join(out))


def _js_string_receiver(method, receiver):
    if not isinstance(receiver, str):
        raise _js_outside(method, receiver)
    return receiver


def _js_m_indexOf(receiver, search, position=_JS_UNDEFINED):
    if type(receiver) is str and type(search) is str and receiver.isascii():
        if position is _JS_UNDEFINED:
            return receiver.find(search)
        if type(position) is int:
            return receiver.find(search, min(max(position, 0), len(receiver)))
    if isinstance(receiver, _JS_BYTES):
        return _js_buffer_index_of(receiver, search, position)
    if isinstance(receiver, list):
        length = len(receiver)
        start = _js_to_integer(position)
        if start == _js_math.inf:
            return -1
        if start < 0:
            start = max(length + start, 0)
        for index in range(int(start), length):
            if _js_strict_eq(receiver[index], search):
                return index
        return -1
    units = _js_code_units(_js_string_receiver("indexOf", receiver))
    needle = _js_code_units(_js_str(search))
    start = min(max(_js_to_integer(position), 0), len(units))
    return units.find(needle, int(start))


def _js_m_lastIndexOf(receiver, search, position=_JS_UNDEFINED):
    if isinstance(receiver, _JS_BYTES):
        return _js_buffer_last_index_of(receiver, search, position)
    units = _js_code_units(_js_string_receiver("lastIndexOf", receiver))
    needle = _js_code_units(_js_str(search))
    number = _js_to_number(_js_to_primitive(position))
    start = _js_math.inf if number != number else _js_to_integer(number)
    start = int(min(max(start, 0), len(units)))
    return units.rfind(needle, 0, start + len(needle))


def _js_pad(method, receiver, length, fill, at_start):
    units = _js_code_units(_js_string_receiver(method, receiver))
    target = _js_to_integer(length)
    if target <= len(units):
        return receiver
    filler = " " if fill is _JS_UNDEFINED else _js_code_units(_js_str(fill))
    if filler == "":
        return receiver
    need = int(target) - len(units)
    padding = (filler * (need // len(filler) + 1))[:need]
    return _js_from_units(padding + units if at_start else units + padding)


def _js_m_padStart(receiver, length, fill=_JS_UNDEFINED):
    return _js_pad("padStart", receiver, length, fill, True)


def _js_m_padEnd(receiver, length, fill=_JS_UNDEFINED):
    return _js_pad("padEnd", receiver, length, fill, False)


def _js_m_repeat(receiver, count=_JS_UNDEFINED):
    text = _js_string_receiver("repeat", receiver)
    times = _js_to_integer(count)
    if times < 0 or times == _js_math.inf:
        raise _JsRangeError(
            f"Invalid count value: {_js_str(_js_to_number(_js_to_primitive(count)))}"
        )
    return _js_from_units(text * int(times))


_JS_LOWER_NODE: _Final = {
    0x1C89: 0x1C8A, 0xA7CB: 0x0264, 0xA7CC: 0xA7CD, 0xA7CE: 0xA7CF, 0xA7D2: 0xA7D3,
    0xA7D4: 0xA7D5, 0xA7DA: 0xA7DB, 0xA7DC: 0x019B,
    **{cp: cp + 0x20 for cp in range(0x10D50, 0x10D66)},
    **{cp: cp + 0x1B for cp in range(0x16EA0, 0x16EB9)},
}
_JS_LOWER_NODE_FIND: _Final = _js_re.compile(
    "[\u1c89\ua7cb\ua7cc\ua7ce\ua7d2\ua7d4\ua7da\ua7dc\U00010d50-\U00010d65\U00016ea0-\U00016eb8]"
).search
_JS_SIGMA_NODE: dict = {}
for _js_first, _js_last, _js_class in (
    (0x0897, 0x0897, 1), (0x0ECE, 0x0ECE, 1), (0x1ACF, 0x1ADD, 1), (0x1AE0, 0x1AEB, 1),
    (0xA7F1, 0xA7F1, 1), (0x10D4E, 0x10D4E, 1), (0x10D69, 0x10D6D, 1), (0x10D6F, 0x10D6F, 1),
    (0x10EC5, 0x10EC5, 1), (0x10EFA, 0x10EFF, 1), (0x11241, 0x11241, 1), (0x113BB, 0x113C0, 1),
    (0x113CE, 0x113CE, 1), (0x113D0, 0x113D0, 1), (0x113D2, 0x113D2, 1), (0x113E1, 0x113E2, 1),
    (0x11B60, 0x11B60, 1), (0x11B62, 0x11B64, 1), (0x11B66, 0x11B66, 1), (0x11DD9, 0x11DD9, 1),
    (0x11F00, 0x11F01, 1), (0x11F36, 0x11F3A, 1), (0x11F40, 0x11F40, 1), (0x11F42, 0x11F42, 1),
    (0x11F5A, 0x11F5A, 1), (0x13439, 0x13440, 1), (0x13447, 0x13455, 1), (0x1611E, 0x16129, 1),
    (0x1612D, 0x1612F, 1), (0x16D40, 0x16D42, 1), (0x16D6B, 0x16D6C, 1), (0x16FF2, 0x16FF3, 1),
    (0x1E030, 0x1E06D, 1), (0x1E08F, 0x1E08F, 1), (0x1E4EB, 0x1E4EF, 1), (0x1E5EE, 0x1E5EF, 1),
    (0x1E6E3, 0x1E6E3, 1), (0x1E6E6, 0x1E6E6, 1), (0x1E6EE, 0x1E6EF, 1), (0x1E6F5, 0x1E6F5, 1),
    (0x1E6FF, 0x1E6FF, 1),
    (0x1C89, 0x1C8A, 2), (0xA7CB, 0xA7CF, 2), (0xA7D2, 0xA7D2, 2), (0xA7D4, 0xA7D4, 2),
    (0xA7DA, 0xA7DC, 2), (0x10D50, 0x10D65, 2), (0x10D70, 0x10D85, 2), (0x16EA0, 0x16EB8, 2),
    (0x16EBB, 0x16ED3, 2), (0x1DF25, 0x1DF2A, 2),
    (0x0295, 0x0295, 0), (0x1171E, 0x1171E, 0),
):
    for _js_cp in range(_js_first, _js_last + 1):
        _JS_SIGMA_NODE[chr(_js_cp)] = _js_class
del _js_first, _js_last, _js_class, _js_cp


@_js_functools.lru_cache(maxsize=4096)
def _js_sigma_class(ch):
    known = _JS_SIGMA_NODE.get(ch)
    if known is not None:
        return known
    behind_cased = ("A" + ch + "\u03a3").lower()[-1] == "\u03c2"
    behind_space = (" " + ch + "\u03a3").lower()[-1] == "\u03c2"
    if behind_cased and not behind_space:
        return 1
    return 2 if behind_space else 0


def _js_final_sigma(text, at):
    j = at - 1
    while j >= 0 and _js_sigma_class(text[j]) == 1:
        j -= 1
    if j < 0 or _js_sigma_class(text[j]) != 2:
        return False
    j = at + 1
    while j < len(text) and _js_sigma_class(text[j]) == 1:
        j += 1
    return j == len(text) or _js_sigma_class(text[j]) != 2


def _js_lower_no_sigma(text):
    if _JS_LOWER_NODE_FIND(text) is not None:
        text = text.translate(_JS_LOWER_NODE)
    return text.lower()


def _js_m_toLowerCase(receiver):
    text = _js_string_receiver("toLowerCase", receiver)
    if text.isascii():
        return text.lower()
    if "\u03a3" not in text:
        return _js_lower_no_sigma(text)
    parts = text.split("\u03a3")
    out = [_js_lower_no_sigma(parts[0])]
    at = len(parts[0])
    last = len(parts) - 1
    for i in range(1, last + 1):
        part = parts[i]
        if part:
            out.append("\u03c2" if _js_final_sigma(text, at) else "\u03c3")
            out.append(_js_lower_no_sigma(part))
        elif i < last:
            out.append("\u03c3")
        else:
            out.append("\u03c2" if _js_final_sigma(text, at) else "\u03c3")
        at += 1 + len(part)
    return "".join(out)


def _js_m_toUpperCase(receiver):
    text = _js_string_receiver("toUpperCase", receiver)
    if not text.isascii():
        raise TypeError("ts2py: .toUpperCase() on a non-ASCII string is outside the subset")
    return text.upper()


class _JsGlobalRegExp:

    __slots__ = ("pattern",)

    def __init__(self, pattern):
        self.pattern = pattern


def _js_m_replace(receiver, pattern, replacement):
    text = _js_string_receiver("replace", receiver)
    if not isinstance(replacement, str):
        raise TypeError("ts2py: .replace() with a non-string replacement is outside the subset")
    if "$" in replacement:
        raise TypeError(
            "ts2py: .replace() with a $ pattern in the replacement is outside the subset"
        )
    units = _js_code_units(text)
    if isinstance(pattern, _JsGlobalRegExp):
        if _js_never_empty(pattern.pattern):
            return _js_from_units(pattern.pattern.sub(lambda _m: replacement, units))
        empty = []

        def step(match):
            if match.end() == match.start():
                empty.append(match)
            return replacement

        plain = pattern.pattern.sub(step, units)
        if not empty:
            return _js_from_units(plain)
        pieces = []
        last = 0
        for match in _js_global_matches(pattern.pattern, units):
            pieces.append(units[last : match.start()])
            pieces.append(replacement)
            last = match.end()
        pieces.append(units[last:])
        return _js_from_units("".join(pieces))
    if isinstance(pattern, _js_re.Pattern):
        return _js_from_units(pattern.sub(lambda _m: replacement, units, count=1))
    needle = _js_code_units(_js_str(pattern))
    at = units.find(needle)
    if at == -1:
        return text
    return _js_from_units(units[:at] + replacement + units[at + len(needle) :])


@_mypyc_attr(native_class=False)
class _JsMatchArray(list):

    __slots__ = ("index", "input")


_JS_MATCH_ARRAY_CLASS: type = _JsMatchArray


def _js_m_exec(receiver, text):
    if not isinstance(receiver, _js_re.Pattern):
        raise _js_outside("exec", receiver)
    subject = _js_str(text)
    match = receiver.search(_js_code_units(subject))
    if match is None:
        return None
    out = _JsMatchArray(
        _JS_UNDEFINED if group is None else _js_from_units(group)
        for group in [match.group(0), *match.groups()]
    )
    out.index = match.start()
    out.input = subject
    return out


_JS_DYNAMIC_RE: dict = {}


def _js_regexp_dynamic(*parts):
    pieces = []
    for index, part in enumerate(parts):
        if index % 2 == 0:
            pieces.append(part)
            continue
        number = part
        if not (
            _js_is_number(number)
            and number == number
            and number == int(number)
            and 0 <= number <= 65535
        ):
            raise TypeError(
                "ts2py: a RegExp repeat count that is not an integer in 0..65535"
                " is outside the subset"
            )
        pieces.append(str(int(number)))
    source = "".join(pieces)
    compiled = _JS_DYNAMIC_RE.get(source)
    if compiled is None:
        compiled = _JS_DYNAMIC_RE[source] = _js_re.compile(source, _js_re.ASCII)
    return compiled


def _js_m_reverse(receiver):
    items = _js_array("reverse", receiver)
    items.reverse()
    return items


def _js_m_pop(receiver):
    items = _js_array("pop", receiver)
    return items.pop() if items else _JS_UNDEFINED


def _js_m_filter(receiver, callback):
    items = _js_array("filter", receiver)
    return [item for index, item in enumerate(items) if _js_truthy(callback(item, index, items))]



_JS_INFINITY: _Final = _js_math.inf
_JS_NAN: _Final = _js_math.nan


def _js_double_out(value):
    if type(value) is float:
        if not value.is_integer() or not -9007199254740992.0 <= value <= 9007199254740992.0:
            return value
        if value == 0 and _js_math.copysign(1.0, value) < 0:
            return value
        return int(value)
    if (
        isinstance(value, float)
        and value == value
        and value not in (_js_math.inf, -_js_math.inf)
        and value.is_integer()
        and abs(value) <= 2**53
        and not (value == 0 and _js_math.copysign(1.0, value) < 0)
    ):
        return int(value)
    return value


def _js_to_numeric(value):
    value = _js_to_primitive(value)
    if isinstance(value, _JsBigInt):
        return value
    return _js_to_number(value)


def _js_mix_error():
    return _JsTypeError("Cannot mix BigInt and other types, use explicit conversions")


def _js_bigint_operands(left, right):
    left, right = _js_to_numeric(left), _js_to_numeric(right)
    if not (isinstance(left, _JsBigInt) and isinstance(right, _JsBigInt)):
        raise _js_mix_error()
    return left.value, right.value


def _js_float_pair(left, right):
    return float(_js_num(left)), float(_js_num(right))


def _js_mul(left, right):
    kind = type(left)
    if kind is float and type(right) is float:
        product = left * right
        if not product.is_integer():
            return product
        return _js_double_out(product)
    if (
        kind is int
        and type(right) is int
        and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX
        and _JS_SAFE_MIN <= right <= _JS_SAFE_MAX
    ):
        if left and right:
            return _js_num(left * right)
        return -0.0 if left < 0 or right < 0 else 0
    kind_r = type(right)
    if (kind is float and (kind_r is int and _JS_SAFE_MIN <= right <= _JS_SAFE_MAX)) or (
        kind_r is float and (kind is int and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX)
    ):
        product = float(left) * float(right)
        if not product.is_integer():
            return product
        return _js_double_out(product)
    left, right = _js_to_numeric(left), _js_to_numeric(right)
    if isinstance(left, _JsBigInt) or isinstance(right, _JsBigInt):
        a, b = _js_bigint_operands(left, right)
        return _JsBigInt(a * b)
    left, right = _js_num(left), _js_num(right)
    if type(left) is int and type(right) is int and left != 0 and right != 0:
        return _js_num(left * right)
    a, b = _js_float_pair(left, right)
    return _js_double_out(a * b)


def _js_div(left, right):
    kind, other = type(left), type(right)
    if (
        kind is int
        and other is int
        and 0 < right <= _JS_SAFE_MAX
        and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX
        and left % right == 0
    ):
        return left // right
    if (
        (kind is float or (kind is int and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX))
        and (other is float or (other is int and _JS_SAFE_MIN <= right <= _JS_SAFE_MAX))
        and right != 0
    ):
        return _js_double_out(float(left) / float(right))
    left, right = _js_to_numeric(left), _js_to_numeric(right)
    if isinstance(left, _JsBigInt) or isinstance(right, _JsBigInt):
        a, b = _js_bigint_operands(left, right)
        if b == 0:
            raise _JsRangeError("Division by zero")
        quotient = abs(a) // abs(b)
        return _JsBigInt(quotient if (a < 0) == (b < 0) else -quotient)
    a, b = _js_float_pair(left, right)
    if b == 0:
        if a == 0 or a != a:
            return _js_math.nan
        negative = (_js_math.copysign(1.0, a) < 0) != (_js_math.copysign(1.0, b) < 0)
        return -_js_math.inf if negative else _js_math.inf
    return _js_double_out(a / b)


def _js_mod(left, right):
    if (
        type(left) is int
        and type(right) is int
        and 0 <= left <= _JS_SAFE_MAX
        and 0 < right <= _JS_SAFE_MAX
    ):
        return left % right
    left, right = _js_to_numeric(left), _js_to_numeric(right)
    if isinstance(left, _JsBigInt) or isinstance(right, _JsBigInt):
        a, b = _js_bigint_operands(left, right)
        if b == 0:
            raise _JsRangeError("Division by zero")
        rest = abs(a) % abs(b)
        return _JsBigInt(-rest if a < 0 else rest)
    a, b = _js_float_pair(left, right)
    if b == 0 or a != a or b != b or a in (_js_math.inf, -_js_math.inf):
        return _js_math.nan
    if b in (_js_math.inf, -_js_math.inf):
        return _js_double_out(a)
    return _js_double_out(_js_math.fmod(a, b))


def _js_neg(value):
    if type(value) is int and value and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:
        return -value
    value = _js_to_numeric(value)
    if isinstance(value, _JsBigInt):
        return _JsBigInt(-value.value)
    value = _js_num(value)
    if type(value) is int and value == 0:
        return -0.0
    return -value


def _js_math_arg(value):
    return _js_num(_js_to_number(_js_to_primitive(value)))


def _js_floor(value):
    kind = type(value)
    if kind is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:
        return value
    if kind is float:
        if value != value or value in (_js_math.inf, -_js_math.inf) or value == 0:
            return value
        return _js_math.floor(value)
    value = _js_math_arg(value)
    if type(value) is int or value != value or value in (_js_math.inf, -_js_math.inf) or value == 0:
        return value
    return _js_math.floor(value)


def _js_abs(value):
    kind = type(value)
    if kind is float or (kind is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX):
        return abs(value)
    return abs(_js_math_arg(value))


def _js_extreme(values, pick_max):
    numbers = [_js_math_arg(value) for value in values]
    best = -_js_math.inf if pick_max else _js_math.inf
    for number in numbers:
        if number != number:
            return _js_math.nan
        if number == best == 0:
            negative = _js_math.copysign(1.0, number) < 0
            if negative != pick_max:
                best = number
        elif (number > best) if pick_max else (number < best):
            best = number
    return best


def _js_number_pair(values):
    if len(values) != 2:
        return False
    a, b = values
    for v in (a, b):
        kind = type(v)
        if kind is float:
            if v != v:
                return False
        elif not (kind is int and _JS_SAFE_MIN <= v <= _JS_SAFE_MAX):
            return False
    return not (a == 0 and b == 0)


def _js_max(*values):
    if _js_number_pair(values):
        return max(values)
    return _js_extreme(values, True)


def _js_min(*values):
    if _js_number_pair(values):
        return min(values)
    return _js_extreme(values, False)


def _js_number(value=0):
    if type(value) is str and 0 < len(value) <= 15 and value.isascii() and value.isdigit():
        return int(value)
    if type(value) is str and value and value.isascii() and not value.strip("0123456789.eE+-"):
        try:
            return _js_double_out(float(value))
        except ValueError:
            pass
    value = _js_to_numeric(value)
    if isinstance(value, _JsBigInt):
        return _js_num(value.value)
    return _js_double_out(value) if isinstance(value, float) else value


def _js_number_is_nan(value):
    return isinstance(value, float) and value != value


_JS_DIGITS: _Final = "0123456789abcdefghijklmnopqrstuvwxyz"


def _js_parse_int(text, radix=_JS_UNDEFINED):
    if (
        type(text) is str
        and type(radix) is int
        and radix == 16
        and text
        and text.isascii()
        and not text.strip(_JS_HEX_DIGITS)
    ):
        return _js_num(int(text, 16))
    text = _js_str(text).lstrip(_JS_WHITESPACE)
    sign = 1
    if text[:1] in ("+", "-"):
        sign = -1 if text[0] == "-" else 1
        text = text[1:]
    base = 0 if radix is _JS_UNDEFINED else _js_to_int32(radix)
    strip_prefix = base in (0, 16)
    if base == 0:
        base = 10
    elif not 2 <= base <= 36:
        return _js_math.nan
    if strip_prefix and text[:2] in ("0x", "0X"):
        text = text[2:]
        base = 16
    digits = _JS_DIGITS[:base]
    end = 0
    while end < len(text) and text[end].lower() in digits and text[end].isascii():
        end += 1
    if end == 0:
        return _js_math.nan
    value = int(text[:end], base)
    if value > 2**53 and base not in (2, 4, 8, 10, 16, 32):
        raise TypeError("ts2py: parseInt past 2^53 in this radix is outside the subset")
    if value == 0 and sign < 0:
        return -0.0
    return _js_num(sign * value)


_JS_HEX_DIGITS: _Final = "0123456789abcdefABCDEF"


_JS_STR_INT_CAP: _Final = 10**4000


def _js_int_to_radix(value, radix):
    if value == 0:
        return "0"
    if radix == 10 and -_JS_STR_INT_CAP < value < _JS_STR_INT_CAP:
        return str(value)
    negative = value < 0
    value = abs(value)
    out = []
    while value:
        value, digit = divmod(value, radix)
        out.append(_JS_DIGITS[digit])
    return ("-" if negative else "") + "".join(reversed(out))


def _js_double_to_radix(value, radix):
    negative = value < 0
    if negative:
        value = -value
    integer = float(_js_math.floor(value))
    fraction = value - integer
    delta = max(0.5 * (_js_math.nextafter(value, _js_math.inf) - value), 5e-324)
    digits = []
    if fraction >= delta:
        while True:
            fraction *= radix
            delta *= radix
            digit = int(fraction)
            digits.append(digit)
            fraction -= digit
            if (fraction > 0.5 or (fraction == 0.5 and digit & 1)) and fraction + delta > 1:
                while True:
                    if not digits:
                        integer += 1
                        break
                    last = digits.pop() + 1
                    if last < radix:
                        digits.append(last)
                        break
                break
            if not fraction >= delta:
                break
    head = []
    while integer / radix >= 9007199254740992.0:
        integer /= radix
        head.append("0")
    while True:
        remainder = _js_math.fmod(integer, radix)
        head.append(_JS_DIGITS[int(remainder)])
        integer = (integer - remainder) / radix
        if not integer > 0:
            break
    text = ("-" if negative else "") + "".join(reversed(head))
    if digits:
        text += "." + "".join(_JS_DIGITS[d] for d in digits)
    return text


def _js_m_toString(receiver, radix=_JS_UNDEFINED):
    if isinstance(receiver, _JS_OBJECT_CLASS):
        return _js_object_to_string(receiver)
    if isinstance(receiver, _JS_BYTES):
        return _js_buffer_to_string(receiver, radix)
    base = 10 if radix is _JS_UNDEFINED else _js_to_integer(radix)
    if not 2 <= base <= 36:
        raise _JsRangeError("toString() radix argument must be between 2 and 36")
    if isinstance(receiver, _JsBigInt):
        return _js_int_to_radix(receiver.value, int(base))
    if _js_is_number(receiver):
        if base == 10:
            return _js_num_str(receiver)
        value = _js_num(receiver)
        if value != value or value in (_js_math.inf, -_js_math.inf):
            return _js_num_str(value)
        if type(value) is int and -(2**53) <= value <= 2**53:
            return _js_int_to_radix(value, int(base))
        return _js_double_to_radix(float(value), int(base))
    if isinstance(receiver, (str, bool, list)) or receiver is None or isinstance(receiver, dict):
        if receiver is None:
            raise TypeError("Cannot read properties of null (reading 'toString')")
        return _js_str(receiver)
    raise _js_outside("toString", receiver)




class _JsBigInt:

    __slots__ = ("value",)

    def __init__(self, value):
        self.value = value

    def __eq__(self, other):
        return isinstance(other, _JsBigInt) and other.value == self.value

    def __hash__(self):
        return hash((_JsBigInt, self.value))

    def __repr__(self):
        return f"{self.value}n"

    def __sub__(self, other):
        a, b = _js_bigint_operands(self, other)
        return _JsBigInt(a - b)

    def __rsub__(self, other):
        a, b = _js_bigint_operands(other, self)
        return _JsBigInt(a - b)

    def __neg__(self):
        return _JsBigInt(-self.value)

    def __add__(self, other):
        a, b = _js_bigint_operands(self, other)
        return _JsBigInt(a + b)

    def __radd__(self, other):
        a, b = _js_bigint_operands(other, self)
        return _JsBigInt(a + b)

    def __lt__(self, other):
        return _js_bigint_less(self, other) is True

    def __gt__(self, other):
        return _js_bigint_less(other, self) is True

    def __le__(self, other):
        return _js_bigint_less(other, self) is False

    def __ge__(self, other):
        return _js_bigint_less(self, other) is False


_JS_BIGINT_TEXT: _Final = _js_re.compile(
    r"[+-]?[0-9]+\Z|0[xX][0-9a-fA-F]+\Z|0[oO][0-7]+\Z|0[bB][01]+\Z", _js_re.ASCII
)


def _js_bigint(value):
    if type(value) is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:
        return _JsBigInt(value)
    value = _js_to_primitive(value)
    if isinstance(value, _JsBigInt):
        return value
    if isinstance(value, bool):
        return _JsBigInt(int(value))
    if _js_is_number(value):
        value = _js_num(value)
        if value != value or value in (_js_math.inf, -_js_math.inf) or value != int(value):
            raise _JsRangeError(
                f"The number {_js_num_str(value)} cannot be converted to a BigInt"
                " because it is not an integer"
            )
        return _JsBigInt(int(value))
    if isinstance(value, str):
        text = value.strip(_JS_WHITESPACE)
        if text == "":
            return _JsBigInt(0)
        if not _JS_BIGINT_TEXT.match(text):
            raise _JsSyntaxError(f"Cannot convert {value} to a BigInt")
        if text[:2].lower() in ("0x", "0o", "0b"):
            return _JsBigInt(int(text[2:], {"x": 16, "o": 8, "b": 2}[text[1].lower()]))
        return _JsBigInt(int(text))
    raise _JsTypeError(f"Cannot convert {_js_str(value)} to a BigInt")


def _js_bigint_less(left, right):

    def exact(value):
        if isinstance(value, _JsBigInt):
            return value.value
        if isinstance(value, str):
            raise TypeError("ts2py: comparing a BigInt with a string is outside the subset")
        return _js_to_number(value)

    left, right = exact(left), exact(right)
    if left != left or right != right:
        return None
    return left < right



_JS_OBJECT_PROTO_NAMES: _Final = frozenset(
    {
        "__proto__",
        "__defineGetter__",
        "__defineSetter__",
        "__lookupGetter__",
        "__lookupSetter__",
        "constructor",
        "hasOwnProperty",
        "isPrototypeOf",
        "propertyIsEnumerable",
        "toLocaleString",
        "toString",
        "valueOf",
    }
)


_JS_STRING_METHODS: _Final = _JS_OBJECT_PROTO_NAMES | frozenset(
    "anchor at big blink bold charAt charCodeAt codePointAt concat endsWith fixed fontcolor "
    "fontsize includes indexOf isWellFormed italics lastIndexOf link localeCompare match matchAll "
    "normalize padEnd padStart repeat replace replaceAll search slice small split startsWith "
    "strike sub substr substring sup toLocaleLowerCase toLocaleUpperCase toLowerCase toUpperCase "
    "toWellFormed trim trimEnd trimLeft trimRight trimStart".split()
)
_JS_ARRAY_METHODS: _Final = _JS_OBJECT_PROTO_NAMES | frozenset(
    "at concat copyWithin entries every fill filter find findIndex findLast findLastIndex flat "
    "flatMap forEach includes indexOf join keys lastIndexOf map pop push reduce reduceRight "
    "reverse shift slice some sort splice toReversed toSorted toSpliced unshift values with".split()
)
_JS_MAP_METHODS: _Final = _JS_OBJECT_PROTO_NAMES | frozenset(
    "clear delete entries forEach get has keys set values".split()
)
_JS_SET_METHODS: _Final = _JS_OBJECT_PROTO_NAMES | frozenset(
    "add clear delete difference entries forEach has intersection isDisjointFrom isSubsetOf "
    "isSupersetOf keys symmetricDifference union values".split()
)
_JS_NUMBER_METHODS: _Final = _JS_OBJECT_PROTO_NAMES | frozenset(
    "toExponential toFixed toPrecision".split()
)
_JS_REGEXP_METHODS: _Final = _JS_OBJECT_PROTO_NAMES | frozenset("compile exec test".split())


def _js_methods_of(obj):
    if isinstance(obj, _JsMap):
        return _JS_MAP_METHODS
    if isinstance(obj, _JsSet):
        return _JS_SET_METHODS
    if isinstance(obj, (int, float)) and not isinstance(obj, bool):
        return _JS_NUMBER_METHODS
    if isinstance(obj, _js_re.Pattern):
        return _JS_REGEXP_METHODS
    return _JS_OBJECT_PROTO_NAMES


def _js_method_value(key):
    return TypeError(f"ts2py: reading the method {key!r} as a value is outside the subset")


def _js_inherited(key):
    return TypeError(f"ts2py: reading the inherited {key!r} is outside the subset")


def _js_class_names(cls, attribute):
    names = _JS_CLASS_NAMES.get((cls, attribute))
    if names is None:
        names = set()
        for klass in cls.__mro__:
            names |= klass.__dict__.get(attribute, frozenset())
        names = _JS_CLASS_NAMES[(cls, attribute)] = frozenset(names)
    return names


_JS_CLASS_NAMES: dict = {}


@_mypyc_attr(native_class=False)
class _JsObject:

    _js_name: _ClassVar[str] = "Object"
    _js_own: _ClassVar[frozenset[str]] = frozenset()
    _js_own_methods: _ClassVar[frozenset[str]] = frozenset()
    _js_held: _ClassVar[frozenset[str]] = frozenset()
    _js_frozen = False

    def __setattr__(self, name, value):
        if self._js_frozen:
            if name in self.__dict__:
                raise _JsTypeError(
                    f"Cannot assign to read only property '{name}' of object '#<{self._js_name}>'"
                )
            raise _JsTypeError(f"Cannot add property {name}, object is not extensible")
        object.__setattr__(self, name, value)


_JS_OBJECT_CLASS: type = _JsObject


def _js_object_get(obj, key):
    own = obj.__dict__
    if key in own and not key.startswith("_"):
        if key in type(obj)._js_held:
            raise _js_held_read(obj, key)
        return own[key]
    if key in _js_class_names(type(obj), "_js_own_methods"):
        raise _js_method_value(key)
    if key in _js_class_names(type(obj), "_js_own"):
        return getattr(obj, key)
    if key in _JS_OBJECT_PROTO_NAMES:
        raise _js_inherited(key)
    if key in ("stack", "cause") and isinstance(obj, _JS_ERROR_CLASS):
        raise TypeError(f"ts2py: reading an Error's {key!r} is outside the subset")
    return _JS_UNDEFINED


def _js_held_read(obj, key):
    return TypeError(
        f"ts2py: reading {key!r} of {type(obj)._js_name}, a member holding a Promise-callable"
        " binding for its kept methods, anywhere but in those kept methods is outside the subset"
    )


def _js_object_to_string(obj):
    if "toString" in _js_class_names(type(obj), "_js_own_methods"):
        result = obj.toString()
        if isinstance(result, (dict, list, _JS_OBJECT_CLASS)):
            raise _JsTypeError("Cannot convert object to primitive value")
        return _js_str(result)
    return "[object Object]"


def _js_invoke(receiver, name, *args):
    if isinstance(receiver, _JS_OBJECT_CLASS) and name in _js_class_names(
        type(receiver), "_js_own_methods"
    ):
        return getattr(receiver, name)(*args)
    if receiver is None or receiver is _JS_UNDEFINED:
        raise TypeError(f"Cannot read properties of {_js_str(receiver)} (reading '{name}')")
    raise _js_outside(name, receiver)


def _js_invoke_kept(receiver, name, *args):
    if isinstance(receiver, _JS_OBJECT_CLASS) and name in _js_class_names(
        type(receiver), "_js_own_methods"
    ):
        kept = "_js_kept_" + name
        method = name
        for cls in type(receiver).__mro__:
            names = cls.__dict__
            if kept in names:
                method = kept
                break
            if name in names:
                break
        answer = getattr(receiver, method)(*args)
        import asyncio

        if asyncio.iscoroutine(answer):
            return answer
        return _js_kept_value(answer)
    if receiver is None or receiver is _JS_UNDEFINED:
        raise TypeError(f"Cannot read properties of {_js_str(receiver)} (reading '{name}')")
    raise _js_outside(name, receiver)


async def _js_kept_value(value):
    return value


def _js_dispatch(receiver, name, builtin, *args):
    if type(receiver) is list:
        return builtin(receiver, *args)
    if isinstance(receiver, _JS_OBJECT_CLASS) and name in _js_class_names(
        type(receiver), "_js_own_methods"
    ):
        return getattr(receiver, name)(*args)
    return builtin(receiver, *args)


def _js_freeze(value):
    if not isinstance(value, _JS_OBJECT_CLASS):
        raise TypeError(
            "ts2py: Object.freeze of anything but a class instance is outside the subset"
        )
    object.__setattr__(value, "_js_frozen", True)
    return value


@_mypyc_attr(native_class=False)
class _JsError(_JsObject, Exception):

    _js_name = "Error"
    _js_own = frozenset({"message", "name", "toString"})
    _js_own_methods = frozenset({"toString"})
    name = "Error"
    message = ""

    def __init__(self, message=_JS_UNDEFINED, *_):
        Exception.__init__(self, "" if message is _JS_UNDEFINED else _js_str(message))
        if message is not _JS_UNDEFINED:
            self.message = _js_str(message)

    def toString(self):
        name = _js_get(self, "name")
        message = _js_get(self, "message")
        name = "Error" if name is _JS_UNDEFINED else _js_str(name)
        message = "" if message is _JS_UNDEFINED else _js_str(message)
        if name == "":
            return message
        if message == "":
            return name
        return name + ": " + message

    def __str__(self):
        return _js_str(_js_get(self, "message"))


_JS_ERROR_CLASS: type = _JsError


_JS_PY_ARGS_NAMES: dict = {}


@_mypyc_attr(native_class=False)
class _JsPyArgsMessage:

    def __get__(self, obj, cls=None):
        if obj is None:
            return ""
        args = obj.args
        if not args:
            return ""
        message = _js_py_args_late(args[0])
        obj.__dict__["message"] = message
        return message


@_mypyc_attr(native_class=False)
class _JsPyArgsError(_JsError):

    message = _JsPyArgsMessage()  # type: ignore[assignment]

    def __init__(self, *args):
        Exception.__init__(self, *args)
        if args and not _js_user_defines(self, "message"):
            first = args[0]
            message = first if type(first) is str else _js_py_args_message(first)
            if message is not None:
                object.__setattr__(self, "message", message)

    __str__ = Exception.__str__

    @classmethod
    def __init_subclass__(cls, **kwargs):
        super().__init_subclass__(**kwargs)
        name = cls.__dict__.get("_js_name")
        if isinstance(name, str):
            _JS_PY_ARGS_NAMES[cls] = name


def _js_py_args_plain(cls, keys):
    for klass in cls.__mro__:
        own = klass.__dict__
        if "_js_name" in own:
            return cls.__name__
        for key in keys:
            if key in own:
                return None
    return None


def _js_py_args_message(first):
    if first is None or first is _JS_UNDEFINED or isinstance(first, (str, int, float)):
        return _js_str(first)
    return None


_JS_PY_ARGS_DEPTH: _Final = 200


def _js_py_args_late(first):
    try:
        if isinstance(first, list):
            return _js_py_args_join(first, [])
        return _js_str(first)
    except TypeError:
        return str(first)


def _js_py_args_join(items, path):
    if len(path) >= _JS_PY_ARGS_DEPTH:
        raise RecursionError(
            f"ts2py: String() of a list nested deeper than {_JS_PY_ARGS_DEPTH} lists"
        )
    for held in path:
        if held is items:
            return ""
    path.append(items)
    try:
        parts = []
        for item in items:
            if _js_is_nullish(item):
                parts.append("")
            elif isinstance(item, list):
                parts.append(_js_py_args_join(item, path))
            else:
                parts.append(_js_str(item))
        return _js_from_units(",".join(parts))
    finally:
        path.pop()


def _js_user_defines(obj, key):
    if key in obj.__dict__:
        return True
    cls = type(obj)
    if "_js_name" in cls.__dict__:
        return False
    for klass in cls.__mro__:
        own = klass.__dict__
        if "_js_name" in own:
            return False
        if key in own:
            return True
    return False


def _js_init_own(obj, key, value):
    if not _js_user_defines(obj, key):
        object.__setattr__(obj, key, value)


def _js_class_doc(cls, doc):
    cls.__doc__ = doc


def _js_new_target_name(obj):
    cls = type(obj)
    name = cls.__dict__.get("_js_name")
    return name if isinstance(name, str) else cls.__name__


@_mypyc_attr(native_class=False)
class _JsTypeError(_JsError, TypeError):
    _js_name = "TypeError"
    name = "TypeError"


_JS_TYPE_ERROR_CLASS: type = _JsTypeError


@_mypyc_attr(native_class=False)
class _JsRangeError(_JsError, ValueError):
    _js_name = "RangeError"
    name = "RangeError"


_JS_RANGE_ERROR_CLASS: type = _JsRangeError


@_mypyc_attr(native_class=False)
class _JsSyntaxError(_JsError, ValueError):
    _js_name = "SyntaxError"
    name = "SyntaxError"


_JS_SYNTAX_ERROR_CLASS: type = _JsSyntaxError


def _js_throw(value):
    if isinstance(value, BaseException):
        return value
    return TypeError("ts2py: throwing a value that is not an Error is outside the subset")


_JS_PROTOTYPES: dict = {}


class _JsPrototype:

    __slots__ = ("name",)

    def __init__(self, name):
        self.name = name


_JS_OBJECT_PROTOTYPE: _Final = _JsPrototype("Object.prototype")

_JS_SUBSET_LEAVES: _Final = (
    bool, int, float, _JsBigInt, _js_re.Pattern, _JsGlobalRegExp, _JsMap, _JsSet, _JsPrototype
)


def _js_is_subset_leaf(obj) -> bool:
    return isinstance(obj, _JS_SUBSET_LEAVES) or callable(obj)


def _js_python_object(obj, what):
    return TypeError(
        f"ts2py: {what} a {type(obj).__name__} (a Python object that is not a value of the subset)"
        " is outside the subset"
    )


def _js_get_prototype_of(value):
    if value is None or value is _JS_UNDEFINED:
        raise _JsTypeError("Cannot convert undefined or null to object")
    if isinstance(value, dict):
        return _JS_OBJECT_PROTOTYPE
    if isinstance(value, _JS_OBJECT_CLASS):
        return type(value)
    kind = (
        "Boolean"
        if isinstance(value, bool)
        else "Number"
        if isinstance(value, (int, float))
        else "String"
        if isinstance(value, str)
        else "Array"
        if isinstance(value, list)
        else type(value).__name__
    )
    if kind not in _JS_PROTOTYPES:
        _JS_PROTOTYPES[kind] = _JsPrototype(kind + ".prototype")
    return _JS_PROTOTYPES[kind]


def _js_own_property_names(value):
    if isinstance(value, dict):
        return _js_own_keys(value)
    if isinstance(value, list):
        return [str(index) for index in range(len(value))]
    if isinstance(value, str):
        return [str(index) for index in range(_js_len(value))]
    if isinstance(value, _JS_OBJECT_CLASS):
        return [key for key in value.__dict__ if not key.startswith("_")]
    if value is None or value is _JS_UNDEFINED:
        raise _JsTypeError("Cannot convert undefined or null to object")
    if isinstance(value, (bool, int, float, _JsBigInt, _JsMap, _JsSet)):
        return []
    raise TypeError(f"ts2py: the keys of {type(value).__name__} are outside the subset")


def _js_object_keys(value):
    return _js_own_property_names(value)


def _js_object_entries(value):
    if type(value) is dict and set(map(type, value)) <= _JS_STR_ONLY:
        if not any(map(str.isdigit, value)):
            return list(map(list, value.items()))
        keys = _js_own_keys(value)
        return list(map(list, zip(keys, map(value.__getitem__, keys), strict=False)))
    return [[key, _js_get(value, key)] for key in _js_own_property_names(value)]


def _js_map_entries(value):
    if type(value) is dict and set(map(type, value)) <= _JS_STR_ONLY:
        out = _JsMap()
        out._entries = value.copy()
        if any(map(str.isdigit, value)):
            out._keys = _JS_REORDER
        return out
    return _JsMap(_js_object_entries(value))


def _js_is_primitive_key(key) -> bool:
    return isinstance(key, (bool, int, float, _JsBigInt)) or key is None or key is _JS_UNDEFINED


def _js_object_has_own(obj, key):
    if obj is None or obj is _JS_UNDEFINED:
        raise _JsTypeError("Cannot convert undefined or null to object")
    if not isinstance(key, str):
        if not _js_is_primitive_key(key):
            raise TypeError("ts2py: Object.hasOwn of a non-primitive key is outside the subset")
        key = _js_str(key)
    if isinstance(obj, dict):
        return key in obj
    if isinstance(obj, (list, str)) and not isinstance(obj, _JS_MATCH_ARRAY_CLASS):
        if key == "length":
            return True
        index = _js_index_key(key)
        return index is not None and index < _js_len(obj)
    if isinstance(obj, (bool, int, float, _JsBigInt)):
        return False
    raise TypeError(f"ts2py: Object.hasOwn on {type(obj).__name__} is outside the subset")


def _js_own_get(obj, key):
    if type(obj) is dict and type(key) is str:
        return obj.get(key, _JS_UNDEFINED)
    return _js_get(obj, key) if _js_object_has_own(obj, key) else _JS_UNDEFINED


def _js_object_from_entries(entries):
    if not isinstance(entries, list):
        raise TypeError("ts2py: Object.fromEntries of anything but an array is outside the subset")
    out = {}
    for entry in entries:
        if not isinstance(entry, list):
            raise TypeError("ts2py: an Object.fromEntries entry not an array is outside the subset")
        key = _js_get(entry, 0)
        if not isinstance(key, str):
            if not _js_is_primitive_key(key):
                raise TypeError("ts2py: Object.fromEntries of an object key is outside the subset")
            key = _js_str(key)
        out[key] = _js_get(entry, 1)
    return out


def _js_spread(value):
    if value is None or value is _JS_UNDEFINED or isinstance(value, (bool, int, float, _JsBigInt)):
        return {}
    return {key: _js_get(value, key) for key in _js_own_property_names(value)}


def _js_in(key, obj):
    if not isinstance(key, str):
        key = _js_str(key)
    if isinstance(obj, dict):
        return key in obj or key in _JS_OBJECT_PROTO_NAMES
    if isinstance(obj, _JS_OBJECT_CLASS):
        return (
            (key in obj.__dict__ and not key.startswith("_"))
            or key in _js_class_names(type(obj), "_js_own")
            or key in _JS_OBJECT_PROTO_NAMES
        )
    if isinstance(obj, list):
        index = _js_index_key(key)
        if index is not None:
            return 0 <= index < len(obj)
        if key == "length":
            return True
        raise TypeError(f"ts2py: {key!r} in an array is outside the subset")
    if isinstance(obj, (_JsMap, _JsSet)):
        names = _JS_MAP_PROTO_NAMES if isinstance(obj, _JsMap) else _JS_SET_PROTO_NAMES
        return key in names or key in _JS_OBJECT_PROTO_NAMES
    if not _js_is_subset_leaf(obj) and not isinstance(obj, str):
        raise _js_python_object(obj, f"{key!r} in")
    raise _JsTypeError(f"Cannot use 'in' operator to search for '{key}' in {_js_str(obj)}")


_JS_MAP_PROTO_NAMES: _Final = frozenset(
    ("clear", "constructor", "delete", "entries", "forEach", "get", "getOrInsert",
     "getOrInsertComputed", "has", "keys", "set", "size", "values")
)
_JS_SET_PROTO_NAMES: _Final = frozenset(
    ("add", "clear", "constructor", "delete", "difference", "entries", "forEach", "has",
     "intersection", "isDisjointFrom", "isSubsetOf", "isSupersetOf", "keys", "size",
     "symmetricDifference", "union", "values")
)


def _js_destructure(value, count):
    if value is None or value is _JS_UNDEFINED:
        raise _JsTypeError(f"{_js_str(value)} is not iterable")
    if isinstance(value, list):
        items = value[:count]
    elif isinstance(value, (str, _JsMap, _JsSet)):
        items = []
        for item in value:
            if len(items) == count:
                break
            items.append(item)
    else:
        raise _JsTypeError("object is not iterable")
    return list(items) + [_JS_UNDEFINED] * (count - len(items))




def _js_number_is_finite(value):
    if type(value) is float:
        return _js_math.isfinite(value)
    if type(value) is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:
        return True
    if not _js_is_number(value):
        return False
    value = _js_num(value)
    return type(value) is int or _js_math.isfinite(value)


def _js_trunc(value):
    if type(value) is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:
        return value
    if type(value) is not float:
        value = _js_math_arg(value)
    if type(value) is int or value != value or value in (_js_math.inf, -_js_math.inf):
        return value
    whole = float(_js_math.trunc(value))
    if whole == 0:
        return _js_math.copysign(0.0, value)
    return _js_double_out(whole)


def _js_m_splice(receiver, start, *rest):
    items = _js_array("splice", receiver)
    length = len(items)
    begin = _js_to_integer(start)
    if begin == -_js_math.inf:
        begin = 0
    elif begin < 0:
        begin = max(length + begin, 0)
    else:
        begin = min(begin, length)
    if not rest:
        count = length - begin
    else:
        count = _js_to_integer(rest[0])
        count = 0 if count == -_js_math.inf else count
        count = int(min(max(count, 0), length - begin))
    removed = items[begin : begin + count]
    items[begin : begin + count] = list(rest[1:])
    return removed


def _js_m_reduce(receiver, callback, *initial):
    items = _js_array("reduce", receiver)
    length = len(items)
    index = 0
    if initial:
        accumulator = initial[0]
    else:
        if length == 0:
            raise _JsTypeError("Reduce of empty array with no initial value")
        accumulator = items[0]
        index = 1
    while index < length:
        if index < len(items):
            accumulator = callback(accumulator, items[index], index, items)
        index += 1
    return accumulator


def _js_opt_get(obj, key):
    if obj is None or obj is _JS_UNDEFINED:
        return _JS_UNDEFINED
    return _js_get(obj, key)


def _js_json_number(text):
    return _js_double_out(float(text))


@_mypyc_attr(native_class=False)
class _JsJsonParseError(_JsSyntaxError):

    def __init__(self, python_message):
        Exception.__init__(self, python_message)
        object.__setattr__(self, "_js_python_message", python_message)

    @property
    def message(self) -> str:  # type: ignore[override]
        raise TypeError("ts2py: the message of a JSON.parse SyntaxError is outside the subset")

    def __str__(self):
        return self._js_python_message


_JS_JSON_PARSE_ERROR_CLASS: type = _JsJsonParseError


def _js_json_int(text):
    if len(text) < 16 and text != "-0":
        return int(text)
    return _js_json_number(text)


def _js_json_ints_exact(text):
    data = text.encode("utf-8", "surrogatepass")
    for match in _JS_JSON_NEG_ZERO_BYTES.finditer(data):
        before = match.start() - 1
        while before >= 0 and data[before] in b" \t\n\r":
            before -= 1
        if before < 0 or data[before] in b"[,:":
            return False
    probe = data.translate(_JS_JSON_RUN_PROBE)
    if _JS_SIXTEEN_ZEROS not in probe or (
        _JS_JSON_RUN_AFTER_TOKEN not in probe and not probe.startswith(_JS_SIXTEEN_ZEROS)
    ):
        return True
    zeros = data.translate(_JS_DIGITS_TO_ZERO)
    at = zeros.find(_JS_SIXTEEN_ZEROS)
    while at != -1:
        before = at - 1
        if before >= 0 and data[before] == 0x2D:
            before -= 1
        while before >= 0 and data[before] in b" \t\n\r":
            before -= 1
        if before < 0 or data[before] in b"[,:":
            return False
        at = zeros.find(_JS_SIXTEEN_ZEROS, _JS_ZERO_RUN.match(zeros, at).end())
    return True


def _js_json_reject_constant(name):
    raise ValueError(name)


def _js_json_parse(text):
    if not isinstance(text, str):
        raise TypeError("ts2py: JSON.parse of anything but a string is outside the subset")
    try:
        if text.startswith("\ufeff"):
            raise _js_jsonlib.JSONDecodeError(
                "Unexpected UTF-8 BOM (decode using utf-8-sig)", text, 0
            )
        decoder = _JS_JSON_DECODER
        size = len(text)
        if (
            size > 2048 or (size > 512 and text.count(",") * 8 > size)
        ) and _js_json_ints_exact(text):
            decoder = _JS_JSON_DECODER_INTS
        collecting = _js_gc.isenabled()
        _js_gc.disable()
        try:
            return decoder.decode(text)
        finally:
            if collecting:
                _js_gc.enable()
    except RecursionError:
        pass
    except ValueError as error:
        raise _JsJsonParseError(str(error)) from None
    try:
        return _js_json_parse_deep(text)
    except _JsJsonParseError:
        raise
    except ValueError as error:
        raise _JsJsonParseError(str(error)) from None


def _js_catch(error):
    if isinstance(error, _JS_ERROR_CLASS) or isinstance(error, OSError):
        return error
    if type(error) is TypeError and str(error).startswith("Cannot read properties of "):
        return error
    raise error


def _js_py_value(value):
    if value is _JS_UNDEFINED or value is None:
        return None
    if isinstance(value, bool) or isinstance(value, str):
        return value
    if isinstance(value, int):
        if -(2**53 - 1) <= value <= 2**53 - 1:
            return value
        return float(_js_num(value))
    if isinstance(value, float):
        if (
            value == value
            and _js_math.isfinite(value)
            and value.is_integer()
            and abs(value) <= 2**53 - 1
            and not (value == 0 and _js_math.copysign(1.0, value) < 0)
        ):
            return int(value)
        return value
    if isinstance(value, list):
        return [_js_py_value(item) for item in value]
    if isinstance(value, dict):
        return {key: _js_py_value(item) for key, item in value.items()}
    raise TypeError(
        f"ts2py: lifting {type(value).__name__} into a Python value is outside the subset"
    )



_JS_BYTES: _Final = (bytes, bytearray, memoryview)


def _js_buffer_to_string(buffer, encoding=_JS_UNDEFINED):
    if encoding is _JS_UNDEFINED or encoding in ("utf8", "utf-8"):
        return bytes(buffer).decode("utf-8", "replace")
    if encoding in ("latin1", "binary"):
        return bytes(buffer).decode("latin-1")
    if encoding == "hex":
        return bytes(buffer).hex()
    if encoding == "base64":
        return _js_base64.b64encode(bytes(buffer)).decode("ascii")
    raise TypeError(f"ts2py: Buffer.toString({encoding!r}) is outside the subset")


def _js_m_equals(receiver, other):
    if not isinstance(receiver, _JS_BYTES):
        raise _js_outside("equals", receiver)
    if not isinstance(other, _JS_BYTES):
        raise TypeError("ts2py: Buffer.equals of anything but a Buffer is outside the subset")
    return bytes(receiver) == bytes(other)


def _js_m_subarray(receiver, start=_JS_UNDEFINED, end=_JS_UNDEFINED):
    if not isinstance(receiver, _JS_BYTES):
        raise _js_outside("subarray", receiver)
    length = len(receiver)
    lo = _js_slice_bound(start, length, 0)
    hi = _js_slice_bound(end, length, length)
    return memoryview(receiver)[lo : max(lo, hi)]


def _js_m_endsWith(receiver, suffix, end=_JS_UNDEFINED):
    if (
        type(receiver) is str
        and type(suffix) is str
        and end is _JS_UNDEFINED
        and receiver.isascii()
        and suffix.isascii()
    ):
        return True if receiver.endswith(suffix) else False
    if isinstance(receiver, str):
        suffix = _js_str(suffix)
        if end is not _JS_UNDEFINED:
            units = _js_code_units(receiver)
            return units.endswith(_js_code_units(suffix), 0, _js_clamp_position(end, len(units)))
        if receiver.isascii() and suffix.isascii():
            return receiver.endswith(suffix)
        return _js_code_units(receiver).endswith(_js_code_units(suffix))
    raise _js_outside("endsWith", receiver)


_JS_NFC_PAIRS_NODE: _Final = {
    (0x105D2, 0x0307): 0x105C9, (0x105DA, 0x0307): 0x105E4, (0x11382, 0x113C9): 0x11383,
    (0x11384, 0x113BB): 0x11385, (0x1138B, 0x113C2): 0x1138E, (0x11390, 0x113C9): 0x11391,
    (0x113C2, 0x113C2): 0x113C5, (0x113C2, 0x113B8): 0x113C7, (0x113C2, 0x113C9): 0x113C8,
    (0x1611E, 0x1611E): 0x16121, (0x1611E, 0x16129): 0x16122, (0x1611E, 0x1611F): 0x16123,
    (0x16129, 0x1611F): 0x16124, (0x1611E, 0x16120): 0x16125, (0x16121, 0x1611F): 0x16126,
    (0x16122, 0x1611F): 0x16127, (0x16121, 0x16120): 0x16128, (0x16D67, 0x16D67): 0x16D68,
    (0x16D63, 0x16D67): 0x16D69, (0x16D69, 0x16D67): 0x16D6A,
}
_JS_NFC_CLASS_NODE: _Final = {}
for _js_first, _js_last, _js_class in (
    (0x0897, 0x0897, 230), (0x1ACF, 0x1ADC, 230), (0x1ADD, 0x1ADD, 220),
    (0x1AE0, 0x1AE5, 230), (0x1AE6, 0x1AE6, 220), (0x1AE7, 0x1AEA, 230),
    (0x1AEB, 0x1AEB, 234), (0x10D69, 0x10D6D, 230), (0x10EFA, 0x10EFB, 220),
    (0x10EFD, 0x10EFF, 220), (0x113CE, 0x113D0, 9), (0x11F41, 0x11F42, 9),
    (0x1612F, 0x1612F, 9), (0x1E08F, 0x1E08F, 230), (0x1E4EC, 0x1E4ED, 232),
    (0x1E4EE, 0x1E4EE, 220), (0x1E4EF, 0x1E4EF, 230), (0x1E5EE, 0x1E5EE, 230),
    (0x1E5EF, 0x1E5EF, 220), (0x1E6E3, 0x1E6E3, 230), (0x1E6E6, 0x1E6E6, 230),
    (0x1E6EE, 0x1E6EF, 230), (0x1E6F5, 0x1E6F5, 230),
):
    for _js_cp in range(_js_first, _js_last + 1):
        if _js_unicodedata.combining(chr(_js_cp)) != _js_class:
            _JS_NFC_CLASS_NODE[_js_cp] = _js_class
_JS_NFC_PAIRS: _Final = {
    pair: composite
    for pair, composite in _JS_NFC_PAIRS_NODE.items()
    if _js_unicodedata.normalize("NFC", chr(pair[0]) + chr(pair[1])) != chr(composite)
}
_JS_NFC_SPLIT: _Final = {composite: pair for pair, composite in _JS_NFC_PAIRS.items()}
_JS_NFC_TOUCHED: _Final = frozenset(
    set(_JS_NFC_CLASS_NODE) | set(_JS_NFC_SPLIT) | {pair[0] for pair in _JS_NFC_PAIRS}
)


def _js_nfc_class(ch):
    return _JS_NFC_CLASS_NODE.get(ord(ch), _js_unicodedata.combining(ch))


def _js_nfc_decompose(ch, out):
    pair = _JS_NFC_SPLIT.get(ord(ch))
    if pair is None:
        out.append(ch)
        return
    _js_nfc_decompose(chr(pair[0]), out)
    _js_nfc_decompose(chr(pair[1]), out)


def _js_nfc_compose(first, second):
    found = _JS_NFC_PAIRS.get((ord(first), ord(second)))
    if found is not None:
        return chr(found)
    both = _js_unicodedata.normalize("NFC", first + second)
    return both if len(both) == 1 else None


def _js_nfc_node(text):
    chars = []
    for ch in _js_unicodedata.normalize("NFD", text):
        _js_nfc_decompose(ch, chars)
    i = 0
    while i < len(chars):
        if _js_nfc_class(chars[i]) == 0:
            i += 1
            continue
        j = i
        while j < len(chars) and _js_nfc_class(chars[j]) != 0:
            j += 1
        chars[i:j] = sorted(chars[i:j], key=_js_nfc_class)
        i = j
    out = []
    starter = -1
    last = 0
    for ch in chars:
        cls = _js_nfc_class(ch)
        if starter >= 0 and (last < cls or last == 0):
            composite = _js_nfc_compose(out[starter], ch)
            if composite is not None:
                out[starter] = composite
                continue
        if cls == 0:
            starter = len(out)
            last = 0
        else:
            last = cls
        out.append(ch)
    return "".join(out)


def _js_m_normalize(receiver, form=_JS_UNDEFINED):
    text = _js_string_receiver("normalize", receiver)
    if form is not _JS_UNDEFINED and form != "NFC":
        raise TypeError("ts2py: .normalize() with a form other than 'NFC' is outside the subset")
    if text.isascii():
        return text
    if _JS_NFC_TOUCHED and not _JS_NFC_TOUCHED.isdisjoint(map(ord, text)):
        return _js_nfc_node(text)
    return _js_unicodedata.normalize("NFC", text)


def _js_m_trim(receiver):
    if isinstance(receiver, str):
        return receiver.strip(_JS_WHITESPACE)
    raise _js_outside("trim", receiver)


def _js_m_values(receiver):
    if isinstance(receiver, _JsMap):
        return [value for _, value in receiver]
    if isinstance(receiver, (_JsSet, list)):
        return list(receiver)
    raise _js_outside("values", receiver)


def _js_m_keys(receiver):
    if isinstance(receiver, _JsMap):
        return [key for key, _ in receiver]
    if isinstance(receiver, _JsSet):
        return list(receiver)
    if isinstance(receiver, list):
        return list(range(len(receiver)))
    raise _js_outside("keys", receiver)


def _js_m_forEach(receiver, callback):
    items = _js_array("forEach", receiver)
    for index in range(len(items)):
        if index < len(items):
            callback(items[index], index, items)
    return _JS_UNDEFINED


def _js_m_copyWithin(receiver, target, start, end=_JS_UNDEFINED):
    items = _js_array("copyWithin", receiver)
    length = len(items)

    def bound(value, default):
        if value is _JS_UNDEFINED:
            return default
        n = _js_to_integer(value)
        if n == -_js_math.inf:
            return 0
        if n < 0:
            return max(length + int(n), 0)
        return length if n == _js_math.inf else min(int(n), length)

    to = bound(target, 0)
    begin = bound(start, 0)
    finish = bound(end, length)
    count = min(finish - begin, length - to)
    if count > 0:
        items[to : to + count] = items[begin : begin + count]
    return items


def _js_to_int32(value):
    number = _js_to_number(_js_to_primitive(value))
    if number != number or number in (_js_math.inf, -_js_math.inf):
        return 0
    n = int(number) & 0xFFFFFFFF
    return n - 0x100000000 if n >= 0x80000000 else n


def _js_shl(left, right):
    if isinstance(left, _JsBigInt) or isinstance(right, _JsBigInt):
        raise TypeError("ts2py: << on a BigInt is outside the subset")
    n = (_js_to_int32(left) << (_js_to_int32(right) & 31)) & 0xFFFFFFFF
    return n - 0x100000000 if n >= 0x80000000 else n


def _js_sar(left, right):
    if isinstance(left, _JsBigInt) or isinstance(right, _JsBigInt):
        raise TypeError("ts2py: >> on a BigInt is outside the subset")
    return _js_to_int32(left) >> (_js_to_int32(right) & 31)




def _js_bitwise_int32(op, left, right):
    if isinstance(left, _JsBigInt) or isinstance(right, _JsBigInt):
        raise TypeError(f"ts2py: {op} on a BigInt is outside the subset")
    return _js_to_int32(left), _js_to_int32(right)


def _js_band(left, right):
    a, b = _js_bitwise_int32("&", left, right)
    return a & b


def _js_bor(left, right):
    a, b = _js_bitwise_int32("|", left, right)
    return a | b


def _js_bxor(left, right):
    a, b = _js_bitwise_int32("^", left, right)
    return a ^ b


def _js_ushr(left, right):
    a, b = _js_bitwise_int32(">>>", left, right)
    return (a & 0xFFFFFFFF) >> (b & 31)


def _js_bnot(value):
    if isinstance(value, _JsBigInt):
        raise TypeError("ts2py: ~ on a BigInt is outside the subset")
    return ~_js_to_int32(value)


_JS_BIG_MAX_BITS: _Final = 1 << 30


def _js_big_and(left, right):
    a, b = _js_bigint_operands(left, right)
    return _JsBigInt(a & b)


def _js_big_or(left, right):
    a, b = _js_bigint_operands(left, right)
    return _JsBigInt(a | b)


def _js_big_xor(left, right):
    a, b = _js_bigint_operands(left, right)
    return _JsBigInt(a ^ b)


def _js_big_shift(value, count):
    if count >= 0:
        if value and abs(value).bit_length() + count > _JS_BIG_MAX_BITS:
            raise _JsRangeError("Maximum BigInt size exceeded")
        return _JsBigInt(value << count)
    if -count > value.bit_length() + 1:
        return _JsBigInt(-1 if value < 0 else 0)
    return _JsBigInt(value >> -count)


def _js_big_shl(left, right):
    a, b = _js_bigint_operands(left, right)
    return _js_big_shift(a, b)


def _js_big_sar(left, right):
    a, b = _js_bigint_operands(left, right)
    return _js_big_shift(a, -b)


def _js_big_ushr(left, right):
    _js_bigint_operands(left, right)
    raise _JsTypeError("BigInts have no unsigned right shift, use >> instead")


def _js_big_not(value):
    value = _js_to_numeric(value)
    if not isinstance(value, _JsBigInt):
        raise TypeError("ts2py: ~ of a value proven a BigInt that is not one is outside the subset")
    return _JsBigInt(~value.value)




def _js_number_arg(value):
    value = _js_to_primitive(value)
    if isinstance(value, _JsBigInt):
        raise _JsTypeError("Cannot convert a BigInt value to a number")
    return _js_to_number(value)


def _js_array_from(items, map_fn=_JS_UNDEFINED):
    if map_fn is not _JS_UNDEFINED and not callable(map_fn):
        raise TypeError(
            "ts2py: Array.from with a mapFn that is not a function is outside the subset"
        )
    if items is None or items is _JS_UNDEFINED:
        shown = "undefined" if items is _JS_UNDEFINED else "object null"
        raise _JsTypeError(
            f"{shown} is not iterable (cannot read property Symbol(Symbol.iterator))"
        )
    out = []
    if type(items) is list:
        index = 0
        while index < len(items):
            value = items[index]
            out.append(value if map_fn is _JS_UNDEFINED else map_fn(value, index))
            index += 1
        return out
    if isinstance(items, (str, _JsSet, _JsMap)):
        for index, value in enumerate(items):
            out.append(value if map_fn is _JS_UNDEFINED else map_fn(value, index))
        return out
    if isinstance(items, (bool, int, float, _JsBigInt)):
        return out
    if type(items) is not dict:
        raise TypeError(f"ts2py: Array.from of a {type(items).__name__} is outside the subset")
    length = _js_to_integer(_js_get(items, "length"))
    length = int(min(max(length, 0), 2**53 - 1))
    if length > 2**32 - 1:
        raise _JsRangeError("Invalid array length")
    for index in range(length):
        value = _js_get(items, str(index))
        out.append(value if map_fn is _JS_UNDEFINED else map_fn(value, index))
    return out


def _js_from_char_code(*codes):
    units = []
    for code in codes:
        if type(code) is int and 0 <= code <= 0xFFFF:
            units.append(chr(code))
            continue
        number = _js_number_arg(code)
        if number != number or number in (_js_math.inf, -_js_math.inf):
            units.append("\x00")
        else:
            units.append(chr(int(number) & 0xFFFF))
    return _js_from_units("".join(units))


def _js_number_is_safe_integer(value):
    if type(value) is int:
        return -9007199254740991 <= value <= 9007199254740991
    if not _js_is_number(value):
        return False
    value = _js_num(value)
    if isinstance(value, int):
        return -9007199254740991 <= value <= 9007199254740991
    return (
        _js_math.isfinite(value) and value.is_integer() and abs(value) <= 9007199254740991.0
    )


def _js_object_is(left, right):
    if _js_is_number(left) and _js_is_number(right):
        a = _js_num(left)
        b = _js_num(right)
        if a != a:
            return b != b
        if a == 0 and b == 0:
            return _js_math.copysign(1.0, a) == _js_math.copysign(1.0, b)
        return a == b
    return _js_strict_eq(left, right)


def _js_fround(value):
    number = float(_js_num(_js_number_arg(value)))
    try:
        rounded = _js_struct.unpack("<f", _js_struct.pack("<f", number))[0]
    except OverflowError:
        rounded = _js_math.copysign(_js_math.inf, number)
    return _js_double_out(rounded)




def _js_m_unshift(receiver, *items):
    items_list = _js_array("unshift", receiver)
    items_list[0:0] = items
    return len(items_list)


def _js_m_clear(receiver):
    if isinstance(receiver, _JsMap):
        receiver._entries.clear()
        receiver._keys = None
        return _JS_UNDEFINED
    if isinstance(receiver, _JsSet):
        receiver._items.clear()
        return _JS_UNDEFINED
    raise _js_outside("clear", receiver)


def _js_m_matchAll(receiver, pattern):
    text = _js_string_receiver("matchAll", receiver)
    if isinstance(pattern, _js_re.Pattern):
        raise _JsTypeError("String.prototype.matchAll called with a non-global RegExp argument")
    if not isinstance(pattern, _JsGlobalRegExp):
        raise TypeError(
            "ts2py: .matchAll() of anything but a g regex literal is outside the subset"
        )
    found = []
    for match in _js_global_matches(pattern.pattern, _js_code_units(text)):
        out = _JsMatchArray(
            _JS_UNDEFINED if group is None else _js_from_units(group)
            for group in [match.group(0), *match.groups()]
        )
        out.index = match.start()
        out.input = text
        found.append(out)
    return found


_JS_NEVER_EMPTY: dict = {}


def _js_never_empty(compiled):
    known = _JS_NEVER_EMPTY.get(compiled)
    if known is None:
        try:
            parsed = _js_re._parser.parse(compiled.pattern, compiled.flags)  # type: ignore[attr-defined]
            known = parsed.getwidth()[0] > 0
        except Exception:  # noqa: BLE001 - any failure means "not proven", the slower path
            known = False
        _JS_NEVER_EMPTY[compiled] = known
    return known


def _js_global_matches(compiled, units):
    found = list(compiled.finditer(units))
    if _js_never_empty(compiled):
        return found
    for match in found:
        if match.end() == match.start():
            break
    else:
        return found
    found = []
    at = 0
    while at <= len(units):
        match = compiled.search(units, at)
        if match is None:
            break
        found.append(match)
        at = match.end() + 1 if match.end() == match.start() else match.end()
    return found


def _js_m_replaceAll(receiver, pattern, replacement):
    text = _js_string_receiver("replaceAll", receiver)
    if isinstance(pattern, (_js_re.Pattern, _JsGlobalRegExp)):
        raise TypeError("ts2py: .replaceAll() of a regex is outside the subset")
    if not isinstance(replacement, str):
        raise TypeError("ts2py: .replaceAll() with a non-string replacement is outside the subset")
    if "$" in replacement:
        raise TypeError(
            "ts2py: .replaceAll() with a $ pattern in the replacement is outside the subset"
        )
    needle = _js_str(pattern)
    if text.isascii() and needle.isascii() and replacement.isascii():
        return text.replace(needle, replacement)
    units = _js_code_units(text)
    return _js_from_units(units.replace(_js_code_units(needle), _js_code_units(replacement)))


def _js_m_toExponential(receiver):
    if not _js_is_number(receiver):
        raise _js_outside("toExponential", receiver)
    value = float(_js_num(receiver))
    if value != value:
        return "NaN"
    if value in (_js_math.inf, -_js_math.inf):
        return "Infinity" if value > 0 else "-Infinity"
    sign = "-" if value < 0 else ""
    value = abs(value)
    if value == 0:
        return "0e+0"
    mantissa, _, exponent = repr(value).partition("e")
    whole, _, fraction = mantissa.partition(".")
    raw = whole + fraction
    stripped = raw.lstrip("0")
    point = len(whole) + (int(exponent) if exponent else 0) - (len(raw) - len(stripped))
    digits = stripped.rstrip("0")
    power = point - 1
    head = digits if len(digits) == 1 else digits[0] + "." + digits[1:]
    return sign + head + "e" + ("+" if power >= 0 else "-") + str(abs(power))


def _js_now():
    return _js_time.time_ns() // 1_000_000


def _js_sleep_ms(ms):
    wait = _js_to_number(_js_to_primitive(ms))
    if wait != wait or wait == _js_math.inf:
        raise TypeError("ts2py: an Atomics.wait that never times out is outside the subset")
    if wait > 0:
        _js_time.sleep(wait / 1000)
    return "timed-out"


def _js_civil(days):
    z = days + 719468
    era = z // 146097
    doe = z - era * 146097
    yoe = (doe - doe // 1460 + doe // 36524 - doe // 146096) // 365
    year = yoe + era * 400
    doy = doe - (365 * yoe + yoe // 4 - yoe // 100)
    mp = (5 * doy + 2) // 153
    day = doy - (153 * mp + 2) // 5 + 1
    month = mp + 3 if mp < 10 else mp - 9
    return year + (month <= 2), month, day


def _js_date_to_iso(value):
    if isinstance(value, bool) or value is None:
        value = 1 if value is True else 0  # ToNumber(true) is 1; false and null are 0
    elif value is _JS_UNDEFINED:
        raise _JsRangeError("Invalid time value")  # ToNumber(undefined) is NaN
    elif not isinstance(value, (int, float)):
        raise TypeError("ts2py: new Date() of anything but a number is outside the subset")
    if isinstance(value, float) and (value != value or value in (_js_math.inf, -_js_math.inf)):
        raise _JsRangeError("Invalid time value")
    if abs(value) > 8.64e15:
        raise _JsRangeError("Invalid time value")
    ms = int(value)  # toward zero, as ToIntegerOrInfinity
    days, rest = divmod(ms, 86_400_000)
    year, month, day = _js_civil(days)
    hours, rest = divmod(rest, 3_600_000)
    minutes, rest = divmod(rest, 60_000)
    seconds, millis = divmod(rest, 1000)
    if 0 <= year <= 9999:
        spelled = f"{year:04d}"
    else:
        spelled = ("-" if year < 0 else "+") + f"{abs(year):06d}"
    return f"{spelled}-{month:02d}-{day:02d}T{hours:02d}:{minutes:02d}:{seconds:02d}.{millis:03d}Z"


def _js_date_utc(value, part):
    if isinstance(value, bool) or value is None:
        value = 1 if value is True else 0  # ToNumber(true) is 1; false and null are 0
    elif value is _JS_UNDEFINED:
        return _JS_NAN  # ToNumber(undefined) is NaN
    elif not isinstance(value, (int, float)):
        raise TypeError("ts2py: new Date() of anything but a number is outside the subset")
    if isinstance(value, float) and (value != value or value in (_js_math.inf, -_js_math.inf)):
        return _JS_NAN
    if abs(value) > 8.64e15:
        return _JS_NAN
    ms = int(value)  # toward zero, as ToIntegerOrInfinity; -0 is +0, as TimeClip makes it
    days, rest = divmod(ms, 86_400_000)
    if part == "FullYear":
        return _js_civil(days)[0]
    if part == "Month":
        return _js_civil(days)[1] - 1
    if part == "Date":
        return _js_civil(days)[2]
    if part == "Hours":
        return rest // 3_600_000
    if part == "Minutes":
        return rest // 60_000 % 60
    if part == "Seconds":
        return rest // 1000 % 60
    if part == "Milliseconds":
        return rest % 1000  # J94-4: the millisecond of the second, 0-999 before 1970 too
    raise TypeError("ts2py: Date.prototype.getUTC" + str(part) + " is outside the subset")


def _js_object_assign(target, *sources):
    if not isinstance(target, (_JS_OBJECT_CLASS, dict)):
        raise TypeError("ts2py: Object.assign onto anything but an object is outside the subset")
    for source in sources:
        if source is None or source is _JS_UNDEFINED:
            continue
        if not isinstance(source, dict):
            raise TypeError(
                "ts2py: Object.assign from anything but a plain object is outside the subset"
            )
        for key in _js_own_keys(source):
            _js_put(target, key, source[key])
    return target


def _js_constructor_of(value):
    if value is None or value is _JS_UNDEFINED:
        raise TypeError(f"Cannot read properties of {_js_str(value)} (reading 'constructor')")
    if isinstance(value, _JS_OBJECT_CLASS):
        name = type(value)._js_name
    elif isinstance(value, bool):
        name = "Boolean"
    elif isinstance(value, (int, float)):
        name = "Number"
    elif isinstance(value, str):
        name = "String"
    elif isinstance(value, list):
        name = "Array"
    elif isinstance(value, dict):
        name = "Object"
    elif isinstance(value, _JsMap):
        name = "Map"
    elif isinstance(value, _JsSet):
        name = "Set"
    elif isinstance(value, BaseException):
        name = type(value).__name__
    else:
        raise TypeError(f"ts2py: the constructor of {type(value).__name__} is outside the subset")
    return {"name": name}


def _js_json_gap(space):
    if isinstance(space, bool) or space is None or space is _JS_UNDEFINED:
        return ""
    if isinstance(space, (int, float)):
        count = min(10, int(_js_to_integer(space)))
        return " " * count if count >= 1 else ""
    if isinstance(space, str):
        return _js_from_units(_js_code_units(space)[:10])
    raise TypeError("ts2py: a JSON.stringify space of that type is outside the subset")


def _js_json_full(value, replacer, gap):
    stack = []

    def prop(holder_value, key, indent):
        value = holder_value
        if replacer is not None:
            value = replacer(key, value)
        if value is None:
            return "null"
        if value is _JS_UNDEFINED or (callable(value) and not isinstance(value, _JS_OBJECT_CLASS)):
            return None
        if isinstance(value, bool):
            return "true" if value else "false"
        if isinstance(value, (int, float)):
            number = _js_num(value)
            if isinstance(number, float) and not _js_math.isfinite(number):
                return "null"
            return _js_num_str(number)
        if isinstance(value, str):
            return _js_json_quote(value)
        if isinstance(value, _JsBigInt):
            raise _JsTypeError("Do not know how to serialize a BigInt")
        if isinstance(value, (_JsMap, _JsSet)):
            items = []
        elif isinstance(value, (list, dict)):
            items = None
        else:
            raise TypeError(
                f"ts2py: JSON.stringify of {type(value).__name__} is outside the subset"
            )
        if any(entry is value for entry in stack):
            raise _JsTypeError("Converting circular structure to JSON")
        stack.append(value)
        inner = indent + gap
        if isinstance(value, list):
            parts = []
            for index, item in enumerate(value):
                part = prop(item, str(index), inner)
                parts.append("null" if part is None else part)
            open_, close = "[", "]"
        else:
            parts = []
            if items is None:
                lookup = {k if isinstance(k, str) else _js_str(k): k for k in value}
                for k in _js_own_keys(value):
                    part = prop(value[lookup[k]], k, inner)
                    if part is not None:
                        parts.append(_js_json_quote(k) + (": " if gap else ":") + part)
            open_, close = "{", "}"
        stack.pop()
        if not parts:
            return open_ + close
        if not gap:
            return open_ + ",".join(parts) + close
        return open_ + "\n" + inner + (",\n" + inner).join(parts) + "\n" + indent + close

    try:
        return prop(value, "", "")
    except RecursionError:
        raise TypeError(
            "ts2py: JSON.stringify nested deeper than the recursion limit is outside the subset"
        ) from None


def _js_json_stringify_with(value, replacer=_JS_UNDEFINED, space=_JS_UNDEFINED):
    if replacer is None or replacer is _JS_UNDEFINED:
        replacer = None
    elif not callable(replacer) or isinstance(replacer, (list, dict, _JS_OBJECT_CLASS)):
        raise TypeError(
            "ts2py: a JSON.stringify replacer that is not a function is outside the subset"
        )
    gap = _js_json_gap(space)
    if replacer is None and not gap:
        return _js_json_stringify(value)
    text = _js_json_full(value, replacer, gap)
    return _JS_UNDEFINED if text is None else text


_JS_JSON_WS: _Final = _js_re.compile(r"[ \t\n\r]*")
_JS_JSON_DECODER: _Final = _js_jsonlib.JSONDecoder(
    parse_int=_js_json_int,
    parse_float=_js_json_number,
    parse_constant=_js_json_reject_constant,
)
_JS_JSON_DECODER_INTS: _Final = _js_jsonlib.JSONDecoder(
    parse_int=int,
    parse_float=_js_json_number,
    parse_constant=_js_json_reject_constant,
)
_JS_DIGITS_TO_ZERO: _Final = bytes.maketrans(b"123456789", b"000000000")
_JS_SIXTEEN_ZEROS: _Final = b"0" * 16
_JS_JSON_NEG_ZERO_BYTES: _Final = _js_re.compile(rb"-0(?![.eE0-9])")
_JS_JSON_RUN_PROBE: _Final = bytes(
    0x30 if 0x30 <= b <= 0x39 else 0x61 if b in b"[,:- \t\n\r" else 0x62 for b in range(256)
)
_JS_JSON_RUN_AFTER_TOKEN: _Final = b"a" + b"0" * 16
_JS_ZERO_RUN: _Final = _js_re.compile(b"0+")
_JS_JSON_NUMBER: _Final = _js_re.compile(r"-?(?:0|[1-9][0-9]*)(\.[0-9]+)?([eE][-+]?[0-9]+)?")


def _js_json_parse_deep(text):
    scan = _js_jsonlib.decoder.scanstring
    ws = _JS_JSON_WS.match
    number = _JS_JSON_NUMBER.match
    n = len(text)

    def fail(at):
        raise _JsJsonParseError(f"Expecting value: char {at}")

    stack = []
    i = ws(text, 0).end()
    while True:
        if i >= n:
            fail(i)
        ch = text[i]
        if ch == "{":
            i = ws(text, i + 1).end()
            if i < n and text[i] == "}":
                value = {}
                i += 1
            else:
                if i >= n or text[i] != '"':
                    fail(i)
                key, i = scan(text, i + 1, True)
                i = ws(text, i).end()
                if i >= n or text[i] != ":":
                    fail(i)
                i = ws(text, i + 1).end()
                stack.append([{}, key])
                continue
        elif ch == "[":
            i = ws(text, i + 1).end()
            if i < n and text[i] == "]":
                value = []
                i += 1
            else:
                stack.append([[], None])
                continue
        elif ch == '"':
            value, i = scan(text, i + 1, True)
        elif ch == "n" and text.startswith("null", i):
            value, i = None, i + 4
        elif ch == "t" and text.startswith("true", i):
            value, i = True, i + 4
        elif ch == "f" and text.startswith("false", i):
            value, i = False, i + 5
        else:
            m = number(text, i)
            if m is None:
                fail(i)
            value, i = _js_json_number(m.group()), m.end()
        while True:
            if not stack:
                i = ws(text, i).end()
                if i != n:
                    raise _JsJsonParseError(f"Extra data: char {i}")
                return value
            frame = stack[-1]
            container = frame[0]
            if isinstance(container, list):
                container.append(value)
            else:
                container[frame[1]] = value
            i = ws(text, i).end()
            if i < n and text[i] == ",":
                i = ws(text, i + 1).end()
                if isinstance(container, dict):
                    if i >= n or text[i] != '"':
                        fail(i)
                    key, i = scan(text, i + 1, True)
                    i = ws(text, i).end()
                    if i >= n or text[i] != ":":
                        fail(i)
                    i = ws(text, i + 1).end()
                    frame[1] = key
                break
            closer = "]" if isinstance(container, list) else "}"
            if i < n and text[i] == closer:
                i += 1
                stack.pop()
                value = container
                continue
            fail(i)




def _js_inc(value):
    if isinstance(value, _JsBigInt):
        raise TypeError("ts2py: ++ on a BigInt is outside the subset")
    return _js_num(_js_to_number(_js_to_primitive(value)) + 1)


def _js_dec(value):
    if isinstance(value, _JsBigInt):
        raise TypeError("ts2py: -- on a BigInt is outside the subset")
    return _js_num(_js_to_number(_js_to_primitive(value)) - 1)


def _js_m_charCodeAt(receiver, position=_JS_UNDEFINED):
    if type(receiver) is str and type(position) is int:
        units = receiver if receiver.isascii() else _js_code_units(receiver)
        return ord(units[position]) if 0 <= position < len(units) else _js_math.nan
    text = _js_string_receiver("charCodeAt", receiver)
    if type(position) is int:
        index = position
    else:
        index = _js_to_integer(position)
    units = text if text.isascii() else _js_code_units(text)
    if 0 <= index < len(units):
        return ord(units[int(index)])
    return _js_math.nan




def _js_m_match(receiver, pattern):
    text = _js_string_receiver("match", receiver)
    if isinstance(pattern, _JsGlobalRegExp):
        units = _js_code_units(text)
        found = [_js_from_units(m.group(0)) for m in _js_global_matches(pattern.pattern, units)]
        return found if found else None
    if isinstance(pattern, _js_re.Pattern):
        return _js_m_exec(pattern, text)
    raise TypeError("ts2py: .match() of anything but a regex literal is outside the subset")


_JS_EXACT: _Final = _js_decimal.Context(prec=1200, Emax=2000, Emin=-2000)


def _js_m_toFixed(receiver, digits=_JS_UNDEFINED):
    if isinstance(receiver, bool) or not isinstance(receiver, (int, float)):
        raise _JsTypeError("Number.prototype.toFixed requires that 'this' be a Number")
    f = _js_to_integer(digits)
    if f in (_js_math.inf, -_js_math.inf) or not 0 <= f <= 100:
        raise _JsRangeError("toFixed() digits argument must be between 0 and 100")
    x = _js_num(receiver)
    if x != x or x in (_js_math.inf, -_js_math.inf):
        return _js_str(x)
    sign = ""
    if x < 0:
        sign, x = "-", -x
    if x >= 1e21:
        return sign + _js_str(x)
    exact = _js_decimal.Decimal(x).scaleb(int(f), _JS_EXACT)
    n = int(exact.to_integral_value(_js_decimal.ROUND_HALF_UP, _JS_EXACT))
    m = str(n)
    if f != 0:
        k = len(m)
        if k <= f:
            m = "0" * (int(f) + 1 - k) + m
            k = int(f) + 1
        m = m[: k - int(f)] + "." + m[k - int(f) :]
    return sign + m


def _js_buffer_index_of(buffer, search, offset):
    kind = type(search)
    if (kind is bytes and search or kind is int and 0 <= search <= 255) and (
        offset is _JS_UNDEFINED or type(offset) is int and offset >= 0
    ):
        at = 0 if offset is _JS_UNDEFINED else offset
        if at >= len(buffer):
            return -1
        if type(buffer) is bytes or type(buffer) is bytearray:
            return buffer.find(search, at)
        return bytes(buffer).find(search, at)
    if isinstance(search, _JS_BYTES):
        needle = bytes(search)
        if not needle:
            raise TypeError("ts2py: Buffer.indexOf of an empty Buffer is outside the subset")
    elif isinstance(search, bool) or not isinstance(search, (int, float)):
        raise TypeError("ts2py: Buffer.indexOf of anything but a byte number is outside the subset")
    else:
        number = _js_to_number(_js_to_primitive(search))
        infinite = number in (_js_math.inf, -_js_math.inf)
        needle = 0 if number != number or infinite else int(number) % 256
    length = len(buffer)
    start = _js_to_number(_js_to_primitive(offset)) if offset is not _JS_UNDEFINED else 0
    if start != start:
        start = 0
    start = _js_to_integer(start)
    if start < 0:
        start = max(length + start, 0)
    if start >= length:
        return -1
    if isinstance(buffer, (bytes, bytearray)):
        return buffer.find(needle, int(start))
    return bytes(buffer).find(needle, int(start))


def _js_buffer_last_index_of(buffer, search, offset):
    if (
        type(search) is int
        and 0 <= search <= 255
        and (offset is _JS_UNDEFINED or type(offset) is int and offset >= 0)
    ):
        size = len(buffer)
        if size == 0:
            return -1
        end = size if offset is _JS_UNDEFINED or offset >= size else offset + 1
        if type(buffer) is bytes or type(buffer) is bytearray:
            return buffer.rfind(search, 0, end)
        return bytes(buffer).rfind(search, 0, end)
    if isinstance(search, bool) or not isinstance(search, (int, float)):
        raise TypeError(
            "ts2py: Buffer.lastIndexOf of anything but a byte number is outside the subset"
        )
    number = _js_to_number(_js_to_primitive(search))
    byte = 0 if number != number or number in (_js_math.inf, -_js_math.inf) else int(number) % 256
    length = len(buffer)
    start = _js_to_number(_js_to_primitive(offset)) if offset is not _JS_UNDEFINED else length
    if start != start:
        start = length
    start = _js_to_integer(start)
    if start < 0:
        if start + length < 0:
            return -1
        start = length + start
    elif start + 1 > length:
        start = length - 1
    if start < 0 or length == 0:
        return -1
    if isinstance(buffer, (bytes, bytearray)):
        return buffer.rfind(byte, 0, int(start) + 1)
    return bytes(buffer).rfind(byte, 0, int(start) + 1)



_JS_F64_MAX: _Final = 2**26
_JS_FLOAT_KINDS: _Final = frozenset({float})
_JS_NUMBER_KINDS: _Final = frozenset({float, int})
_JS_INT_KINDS: _Final = frozenset({int})


def _js_f64_new(length):
    original = length
    if not _js_is_number(length):
        if isinstance(length, _JsBigInt):
            raise _JsTypeError("Cannot convert a BigInt value to a number")
        if not (length is None or length is _JS_UNDEFINED or isinstance(length, (bool, str))):
            raise TypeError(
                "ts2py: new Float64Array of anything but a length is outside the subset"
            )
        length = _js_to_number(length)
    length = _js_num(length)
    if length != length:
        count = 0
    elif length in (_js_math.inf, -_js_math.inf):
        count = -1
    else:
        count = int(length)
    if count < 0 or count > 2**53 - 1:
        raise _JsRangeError("Invalid typed array length: " + _js_str(original))
    if count > _JS_F64_MAX:
        raise TypeError("ts2py: a Float64Array longer than 2**26 elements is outside the subset")
    return [0.0] * count


def _js_f64_index(array, key):
    kind = type(key)
    if kind is int:
        return key if 0 <= key < len(array) else -1
    if kind is float:
        if key.is_integer() and 0 <= key < len(array):
            return int(key)
        return -1
    if kind is str:
        if key == "-0":
            return -1
        number = _js_to_number(key)
        if _js_num_str(number) == key:
            return _js_f64_index(array, number)
    if _js_is_number(key):  # a subclass of int or float, or an int past 2**53
        return _js_f64_index(array, float(_js_num(key)))
    raise TypeError("ts2py: a Float64Array key that is not a number is outside the subset")


def _js_ta_get(array, key):
    if type(key) is int:
        return array[key] if 0 <= key < len(array) else _JS_UNDEFINED
    at = _js_f64_index(array, key)
    return array[at] if at >= 0 else _JS_UNDEFINED


def _js_to_f64(value):
    if type(value) is float:
        return value
    number = _js_to_numeric(value)
    if isinstance(number, _JsBigInt):
        raise _JsTypeError("Cannot convert a BigInt value to a number")
    return float(_js_num(number))


def _js_ta_put(array, key, value):
    number = _js_to_f64(value)
    if type(key) is int:
        if 0 <= key < len(array):
            array[key] = number
        return
    at = _js_f64_index(array, key)
    if at >= 0:
        array[at] = number


def _js_fdiv(left, right):
    return left / right if right else _js_div(left, right)


def _js_doubles(items, start, stop):
    part = items if start == 0 and stop == len(items) else items[start:stop]
    kinds = frozenset(map(type, part))
    if kinds <= _JS_FLOAT_KINDS:
        return True
    if not kinds <= _JS_NUMBER_KINDS:
        return False
    if kinds == _JS_INT_KINDS:
        return _JS_SAFE_MIN <= min(part) and max(part) <= _JS_SAFE_MAX
    return all(_JS_SAFE_MIN <= v <= _JS_SAFE_MAX for v in part if type(v) is int)


_JS_V8_MIN_GALLOP: _Final = 7


def _js_v8_timsort(items, cmp):
    n = len(items)
    if n < 2:
        return items
    a = items  # work array, sorted in place
    if n <= 7:
        _js_v8_binary_insertion(a, cmp, 0, 1, n)
        return items
    st = {"min_gallop": _JS_V8_MIN_GALLOP}
    runs = []  # [base, len]
    remaining = n
    low = 0
    minrun = _js_v8_min_run(n)
    while remaining:
        run = _js_v8_count_run(a, cmp, low, low + remaining)
        if run < minrun:
            forced = min(minrun, remaining)
            _js_v8_binary_insertion(a, cmp, low, low + run, low + forced)
            run = forced
        runs.append([low, run])
        _js_v8_merge_collapse(a, cmp, runs, st)
        low += run
        remaining -= run
    _js_v8_merge_force_collapse(a, cmp, runs, st)
    return items


def _js_v8_lt(cmp, x, y):
    return cmp(x, y) < 0


def _js_v8_min_run(n):
    r = 0
    while n >= 64:
        r |= n & 1
        n >>= 1
    return n + r


def _js_v8_binary_insertion(a, cmp, low, start, high):
    if start == low:
        start += 1
    while start < high:
        pivot = a[start]
        left, right = low, start
        while left < right:
            mid = left + ((right - left) >> 1)
            if _js_v8_lt(cmp, pivot, a[mid]):
                right = mid
            else:
                left = mid + 1
        a[left + 1 : start + 1] = a[left:start]
        a[left] = pivot
        start += 1


def _js_v8_count_run(a, cmp, low, high):
    lo = low + 1
    if lo == high:
        return 1
    run = 2
    descending = _js_v8_lt(cmp, a[lo], a[lo - 1])
    prev = a[lo]
    idx = lo + 1
    while idx < high:
        cur = a[idx]
        order_lt = _js_v8_lt(cmp, cur, prev)
        if descending:
            if not order_lt:
                break
        elif order_lt:
            break
        prev = cur
        run += 1
        idx += 1
    if descending:
        a[low : low + run] = a[low : low + run][::-1]
    return run


def _js_v8_merge_collapse(a, cmp, runs, st):
    while len(runs) > 1:
        n = len(runs) - 2
        if (n > 0 and runs[n - 1][1] <= runs[n][1] + runs[n + 1][1]) or (
            n > 1 and runs[n - 2][1] <= runs[n - 1][1] + runs[n][1]
        ):
            if runs[n - 1][1] < runs[n + 1][1]:
                n -= 1
            _js_v8_merge_at(a, cmp, runs, n, st)
        elif runs[n][1] <= runs[n + 1][1]:
            _js_v8_merge_at(a, cmp, runs, n, st)
        else:
            break


def _js_v8_merge_force_collapse(a, cmp, runs, st):
    while len(runs) > 1:
        n = len(runs) - 2
        if n > 0 and runs[n - 1][1] < runs[n + 1][1]:
            n -= 1
        _js_v8_merge_at(a, cmp, runs, n, st)


def _js_v8_merge_at(a, cmp, runs, i, st):
    base_a, len_a = runs[i]
    base_b, len_b = runs[i + 1]
    runs[i][1] = len_a + len_b
    del runs[i + 1]
    k = _js_v8_gallop_right(a, cmp, a[base_b], base_a, len_a, 0)
    base_a += k
    len_a -= k
    if len_a == 0:
        return
    len_b = _js_v8_gallop_left(a, cmp, a[base_a + len_a - 1], base_b, len_b, len_b - 1)
    if len_b == 0:
        return
    if len_a <= len_b:
        _js_v8_merge_low(a, cmp, base_a, len_a, base_b, len_b, st)
    else:
        _js_v8_merge_high(a, cmp, base_a, len_a, base_b, len_b, st)


def _js_v8_gallop_left(arr, cmp, key, base, length, hint):
    last_ofs, ofs = 0, 1
    if _js_v8_lt(cmp, arr[base + hint], key):
        max_ofs = length - hint
        while ofs < max_ofs:
            if _js_v8_lt(cmp, arr[base + hint + ofs], key):
                last_ofs = ofs
                ofs = (ofs << 1) + 1
            else:
                break
        if ofs > max_ofs:
            ofs = max_ofs
        last_ofs += hint
        ofs += hint
    else:
        max_ofs = hint + 1
        while ofs < max_ofs:
            if _js_v8_lt(cmp, arr[base + hint - ofs], key):
                break
            last_ofs = ofs
            ofs = (ofs << 1) + 1
        if ofs > max_ofs:
            ofs = max_ofs
        last_ofs, ofs = hint - ofs, hint - last_ofs
    last_ofs += 1
    while last_ofs < ofs:
        m = last_ofs + ((ofs - last_ofs) >> 1)
        if _js_v8_lt(cmp, arr[base + m], key):
            last_ofs = m + 1
        else:
            ofs = m
    return ofs


def _js_v8_gallop_right(arr, cmp, key, base, length, hint):
    last_ofs, ofs = 0, 1
    if _js_v8_lt(cmp, key, arr[base + hint]):
        max_ofs = hint + 1
        while ofs < max_ofs:
            if _js_v8_lt(cmp, key, arr[base + hint - ofs]):
                last_ofs = ofs
                ofs = (ofs << 1) + 1
            else:
                break
        if ofs > max_ofs:
            ofs = max_ofs
        last_ofs, ofs = hint - ofs, hint - last_ofs
    else:
        max_ofs = length - hint
        while ofs < max_ofs:
            if _js_v8_lt(cmp, key, arr[base + hint + ofs]):
                break
            last_ofs = ofs
            ofs = (ofs << 1) + 1
        if ofs > max_ofs:
            ofs = max_ofs
        last_ofs += hint
        ofs += hint
    last_ofs += 1
    while last_ofs < ofs:
        m = last_ofs + ((ofs - last_ofs) >> 1)
        if _js_v8_lt(cmp, key, arr[base + m]):
            ofs = m
        else:
            last_ofs = m + 1
    return ofs


def _js_v8_merge_low(a, cmp, base_a, len_a, base_b, len_b, st):
    temp = a[base_a : base_a + len_a]
    dest = base_a
    ct = 0
    cb = base_b
    a[dest] = a[cb]
    dest += 1
    cb += 1
    len_b -= 1
    if len_b == 0:
        a[dest : dest + len_a] = temp[ct : ct + len_a]
        return
    if len_a == 1:
        a[dest : dest + len_b] = a[cb : cb + len_b]
        a[dest + len_b] = temp[ct]
        return
    min_gallop = st["min_gallop"]
    while True:
        wins_a = wins_b = 0
        done = None
        while True:
            if _js_v8_lt(cmp, a[cb], temp[ct]):
                a[dest] = a[cb]
                dest += 1
                cb += 1
                wins_b += 1
                wins_a = 0
                len_b -= 1
                if len_b == 0:
                    done = "succeed"
                    break
                if wins_b >= min_gallop:
                    break
            else:
                a[dest] = temp[ct]
                dest += 1
                ct += 1
                wins_a += 1
                wins_b = 0
                len_a -= 1
                if len_a == 1:
                    done = "copyb"
                    break
                if wins_a >= min_gallop:
                    break
        if done is None:
            min_gallop += 1
            first = True
            while first or wins_a >= _JS_V8_MIN_GALLOP or wins_b >= _JS_V8_MIN_GALLOP:
                first = False
                min_gallop = max(1, min_gallop - 1)
                st["min_gallop"] = min_gallop
                wins_a = _js_v8_gallop_right(temp, cmp, a[cb], ct, len_a, 0)
                if wins_a > 0:
                    a[dest : dest + wins_a] = temp[ct : ct + wins_a]
                    dest += wins_a
                    ct += wins_a
                    len_a -= wins_a
                    if len_a == 1:
                        done = "copyb"
                        break
                    if len_a == 0:
                        done = "succeed"
                        break
                a[dest] = a[cb]
                dest += 1
                cb += 1
                len_b -= 1
                if len_b == 0:
                    done = "succeed"
                    break
                wins_b = _js_v8_gallop_left(a, cmp, temp[ct], cb, len_b, 0)
                if wins_b > 0:
                    a[dest : dest + wins_b] = a[cb : cb + wins_b]
                    dest += wins_b
                    cb += wins_b
                    len_b -= wins_b
                    if len_b == 0:
                        done = "succeed"
                        break
                a[dest] = temp[ct]
                dest += 1
                ct += 1
                len_a -= 1
                if len_a == 1:
                    done = "copyb"
                    break
            if done is None:
                min_gallop += 1
                st["min_gallop"] = min_gallop
                continue
        if done == "succeed":
            if len_a > 0:
                a[dest : dest + len_a] = temp[ct : ct + len_a]
        else:
            a[dest : dest + len_b] = a[cb : cb + len_b]
            a[dest + len_b] = temp[ct]
        return


def _js_v8_merge_high(a, cmp, base_a, len_a, base_b, len_b, st):
    temp = a[base_b : base_b + len_b]
    dest = base_b + len_b - 1
    ct = len_b - 1
    ca = base_a + len_a - 1
    a[dest] = a[ca]
    dest -= 1
    ca -= 1
    len_a -= 1
    if len_a == 0:
        a[dest - (len_b - 1) : dest + 1] = temp[0:len_b]
        return
    if len_b == 1:
        dest -= len_a
        ca -= len_a
        a[dest + 1 : dest + 1 + len_a] = a[ca + 1 : ca + 1 + len_a]
        a[dest] = temp[ct]
        return
    min_gallop = st["min_gallop"]
    while True:
        wins_a = wins_b = 0
        done = None
        while True:
            if _js_v8_lt(cmp, temp[ct], a[ca]):
                a[dest] = a[ca]
                dest -= 1
                ca -= 1
                wins_a += 1
                wins_b = 0
                len_a -= 1
                if len_a == 0:
                    done = "succeed"
                    break
                if wins_a >= min_gallop:
                    break
            else:
                a[dest] = temp[ct]
                dest -= 1
                ct -= 1
                wins_b += 1
                wins_a = 0
                len_b -= 1
                if len_b == 1:
                    done = "copya"
                    break
                if wins_b >= min_gallop:
                    break
        if done is None:
            min_gallop += 1
            first = True
            while first or wins_a >= _JS_V8_MIN_GALLOP or wins_b >= _JS_V8_MIN_GALLOP:
                first = False
                min_gallop = max(1, min_gallop - 1)
                st["min_gallop"] = min_gallop
                k = _js_v8_gallop_right(a, cmp, temp[ct], base_a, len_a, len_a - 1)
                wins_a = len_a - k
                if wins_a > 0:
                    dest -= wins_a
                    ca -= wins_a
                    a[dest + 1 : dest + 1 + wins_a] = a[ca + 1 : ca + 1 + wins_a]
                    len_a -= wins_a
                    if len_a == 0:
                        done = "succeed"
                        break
                a[dest] = temp[ct]
                dest -= 1
                ct -= 1
                len_b -= 1
                if len_b == 1:
                    done = "copya"
                    break
                k = _js_v8_gallop_left(temp, cmp, a[ca], 0, len_b, len_b - 1)
                wins_b = len_b - k
                if wins_b > 0:
                    dest -= wins_b
                    ct -= wins_b
                    a[dest + 1 : dest + 1 + wins_b] = temp[ct + 1 : ct + 1 + wins_b]
                    len_b -= wins_b
                    if len_b == 1:
                        done = "copya"
                        break
                    if len_b == 0:
                        done = "succeed"
                        break
                a[dest] = a[ca]
                dest -= 1
                ca -= 1
                len_a -= 1
                if len_a == 0:
                    done = "succeed"
                    break
            if done is None:
                min_gallop += 1
                st["min_gallop"] = min_gallop
                continue
        if done == "succeed":
            if len_b > 0:
                a[dest - (len_b - 1) : dest + 1] = temp[0:len_b]
        else:
            dest -= len_a
            ca -= len_a
            a[dest + 1 : dest + 1 + len_a] = a[ca + 1 : ca + 1 + len_a]
            a[dest] = temp[ct]
        return


def _js_v8_sort(items, compare):
    present = [item for item in items if item is not _JS_UNDEFINED]
    missing = len(items) - len(present)

    def order(left, right):
        result = compare(left, right)
        if isinstance(result, bool):
            result = int(result)
        if not _js_is_number(result) or result != result:
            return 0
        return result

    _js_v8_timsort(present, order)
    items[:] = present + [_JS_UNDEFINED] * missing
    return items


def _js_rows(items, n, wanted):
    if n == 2 and type(items) is _JsMap and items._keys is None:
        entries = items._entries
        for tag in list(entries):
            value = entries.get(tag, _JS_ABSENT)
            if value is not _JS_ABSENT:
                yield tag, value
        return
    for item in items:
        if type(item) is list and len(item) >= n:
            yield item if len(item) == n else item[:n]
        else:
            yield [_js_get(item, k) if k in wanted else None for k in range(n)]


def _js_row(item, n, wanted):
    if type(item) is list and len(item) >= n:
        return item[:n]
    return [_js_get(item, k) if k in wanted else None for k in range(n)]


def _js_sort_keyed(items, key, descending, compare):
    if type(items) is list and len(items) > 1 and _JS_UNDEFINED not in items:
        try:
            keys = list(map(key, items))
        except Exception:  # noqa: BLE001 - the general sort below raises what JS would
            return _js_m_sort(items, compare)
        if _js_doubles(keys, 0, len(keys)) and not any(map(_js_math.isnan, keys)):
            order = sorted(range(len(items)), key=keys.__getitem__, reverse=descending)
            items[:] = list(map(items.__getitem__, order))
            return items
    return _js_m_sort(items, compare)


def _js_sort_num(items, descending, compare):
    if (
        type(items) is list
        and len(items) > 1
        and set(map(type, items)) == _JS_INT_ONLY
        and _JS_SAFE_MIN <= min(items)
        and max(items) <= _JS_SAFE_MAX
    ):
        items.sort(reverse=descending is True)
        return items
    return _js_sort_keyed(items, _js_sort_self, descending, compare)


def _js_sort_self(a, *_):
    return a


def _js_sort_unique(items, compare):
    if (
        type(items) is list
        and getattr(compare, "_js_codepoint_order", False)
        and set(map(type, items)) <= _JS_STR_ONLY
    ):
        return sorted(set(items))
    return _js_m_sort([*_JsSet(items)], compare)


def _js_sort_lex(items, parts, compare):
    if type(items) is list and len(items) > 1 and _JS_UNDEFINED not in items:
        try:
            cols = [list(map(key, items)) for key, _, _ in parts]
        except Exception:  # noqa: BLE001 - the general sort below raises what JS would
            return _js_m_sort(items, compare)
        for (_, _, codepoint), keys in zip(parts, cols, strict=True):
            if codepoint:
                if not all(type(k) is str for k in keys):
                    return _js_m_sort(items, compare)
            elif not _js_doubles(keys, 0, len(keys)) or any(map(_js_math.isnan, keys)):
                return _js_m_sort(items, compare)
        order = list(range(len(items)))
        for (_, descending, _), keys in reversed(list(zip(parts, cols, strict=True))):
            order.sort(key=keys.__getitem__, reverse=descending)
        items[:] = list(map(items.__getitem__, order))
        return items
    return _js_m_sort(items, compare)


def _js_sort_by_f64(items, keys, descending, compare):
    if type(items) is list:
        if not items:
            return items
        ints = frozenset(map(type, items)) == _JS_INT_KINDS
        if ints and min(items) >= 0 and max(items) < len(keys):
            if not any(map(_js_math.isnan, map(keys.__getitem__, items))):
                items.sort()
                items.sort(key=keys.__getitem__, reverse=descending)
                return items
        return _js_v8_sort(items, compare)
    return _js_m_sort(items, compare)


def _js_instanceof(value, cls) -> bool:
    return isinstance(value, cls)



_JS_LIFT_SAFE_INT: _Final = 2**53 - 1
_JS_LIFT_SAME: _Final = frozenset({str, bool, type(None)})


_JS_LIFT_INT: _Final = frozenset({int})


def _js_lift_ints_safe(ints):
    return -_JS_LIFT_SAFE_INT <= min(ints) and max(ints) <= _JS_LIFT_SAFE_INT


_JS_LIFT_LIST: _Final = frozenset({list})
_JS_LIFT_DICT: _Final = frozenset({dict})
_JS_LIFT_STR: _Final = frozenset({str})
_JS_LIFT_FLAT: _Final = _JS_LIFT_SAME | {int, list, dict}


def _js_lift_values_same(values):
    kinds = set(map(type, values))
    if kinds <= _JS_LIFT_SAME:
        return True
    if not kinds <= _JS_LIFT_FLAT:
        return False
    if int in kinds and not _js_lift_ints_safe(
        values if kinds == _JS_LIFT_INT else [v for v in values if type(v) is int]
    ):
        return False
    if list in kinds:
        lists = values if kinds == _JS_LIFT_LIST else [v for v in values if type(v) is list]
        if not _js_lift_values_same(list(_js_itertools.chain.from_iterable(lists))):
            return False
    if dict in kinds:
        dicts = values if kinds == _JS_LIFT_DICT else [v for v in values if type(v) is dict]
        keys = list(_js_itertools.chain.from_iterable(dicts))
        if not set(map(type, keys)) <= _JS_LIFT_STR or any(map(str.isdigit, keys)):
            return False
        values = list(_js_itertools.chain.from_iterable(map(dict.values, dicts)))
        if not _js_lift_values_same(values):
            return False
    return True


def _js_py_round_float9(x, *_):
    if type(x) is float and x > 0.0:
        y = x * 1e9
        if y < 1099511627776.0:
            whole = _js_math.floor(y)
            frac = y - whole
            if abs(frac - 0.5) > 1e-3:
                return (whole if frac < 0.5 else whole + 1) / 1e9
    return round(x if type(x) is float else _js_num(x), 9)


def _js_lifted(value):
    kind = type(value)
    if kind in _JS_LIFT_SAME:
        return value
    if kind is int:
        return value if -_JS_LIFT_SAFE_INT <= value <= _JS_LIFT_SAFE_INT else float(value)
    if kind is float:
        if value.is_integer() and -_JS_LIFT_SAFE_INT <= value <= _JS_LIFT_SAFE_INT and not (
            value == 0 and _js_math.copysign(1.0, value) < 0
        ):
            return int(value)
        return value
    if kind is list:
        if _js_lift_values_same(value):
            return value
        return [_js_lifted(item) for item in value]
    if kind is dict:
        keys = _js_own_keys(value)
        if keys == list(value) and _js_lift_values_same(list(value.values())):
            return value
        return {key: _js_lifted(value[key]) for key in keys}
    if value is _JS_UNDEFINED:
        return None
    if kind is _JsMap and value._keys is None:
        entries = value._entries
        if set(map(type, entries)) <= _JS_LIFT_STR and _js_lift_values_same(list(entries.values())):
            return dict(entries)
    if isinstance(value, _JsMap):
        return {_js_str(key): _js_lifted(item) for key, item in value}
    if kind is _JsBigInt:
        return value.value
    raise TypeError(f"ts2py: dumpJsValue of a {kind.__name__} is outside the subset")


def _js_run_sync(coro):
    import asyncio

    running = True
    host = None
    try:
        host = asyncio.get_running_loop()
    except RuntimeError:
        running = False
    if not running:
        with asyncio.Runner() as runner:
            _js_jobs_first(runner.get_loop())
            runner.get_loop().set_task_factory(_js_eager_factory())
            return runner.run(_js_run_main(coro))
    import contextvars
    import threading

    loops = []
    box = []
    done = threading.Event()

    def work():
        try:
            with asyncio.Runner() as runner:
                loop = runner.get_loop()
                _js_jobs_first(loop)
                loop.set_task_factory(_js_eager_factory())
                loops.append(loop)
                box.append((True, runner.run(_js_run_main(coro))))
        except BaseException as error:  # noqa: BLE001 -- handed to the caller as itself
            box.append((False, error))
        finally:
            done.set()

    worker = threading.Thread(
        target=contextvars.copy_context().run, args=(work,), name="ts2py-run-sync"
    )
    worker.start()
    try:
        import time

        base = len(getattr(host, "_ready", ()))
        since = None
        while not done.wait(0.25):
            if loops and _js_run_sync_stalled(host, base, loops[0]):
                now = time.monotonic()
                if since is None:
                    since = now
                elif now - since >= _JS_RUN_SYNC_STALL[0]:
                    raise TypeError(_JS_RUN_SYNC_DEADLOCK)
            else:
                since = None
    except BaseException:
        if loops:
            try:
                asyncio.BaseEventLoop.call_soon_threadsafe(loops[0], _js_run_sync_cancel, loops[0])
            except RuntimeError:
                pass
        while not done.is_set():
            try:
                done.wait()
            except BaseException:  # noqa: BLE001 -- the first one leaves below
                continue
        worker.join()
        raise
    worker.join()
    ok, value = box[0]
    if ok:
        return value
    raise value


_JS_RUN_SYNC_STALL: list = [10.0]

_JS_RUN_SYNC_DEADLOCK: _Final = (
    "ts2py: a sync wrapper called on the thread of a running event loop, whose kept body waits"
    " on work handed to that loop, is outside the subset (the loop cannot run until the wrapper"
    " answers: call the wrapper from another thread, as asyncio.to_thread does)"
)


def _js_run_sync_stalled(host, base, loop):
    try:
        ready = getattr(host, "_ready", None)
        if ready is None or len(ready) <= base:
            return False
        if loop._ready or loop._js_threads[0]:
            return False
        for handle in list(loop._scheduled):
            if not handle._cancelled:
                return False
        return len(loop._selector.get_map()) <= 1
    except Exception:  # noqa: BLE001 -- a loop read from another thread mid-change: not stalled
        return False


_JS_ERASED_AWAIT: _Final = (
    "ts2py: awaiting what an async def answers in a function no host row keeps is outside the"
    " subset (an erased function cannot wait: name it in an [[async_kept]] row, or its caller"
    " in an [[async_boundary]] row)"
)

_JS_CROSS_AWAITABLE: _Final = (
    "ts2py: a boundary awaiting an awaitable that is not a coroutine (a future, a task) is"
    " outside the subset (it belongs to an event loop the boundary does not run)"
)


def _js_cross(value):
    if getattr(value, "__await__", None) is None:
        return value
    if getattr(value, "close", None) is None:
        raise TypeError(_JS_CROSS_AWAITABLE)
    return _js_run_sync(value)


def _js_erased(value):
    if getattr(value, "__await__", None) is None:
        return value
    close = getattr(value, "close", None)
    if close is not None:
        close()
    raise TypeError(_JS_ERASED_AWAIT)


def _js_run_sync_cancel(loop):
    import asyncio

    for task in asyncio.all_tasks(loop):
        task.cancel()


async def _js_run_main(coro):
    import asyncio

    try:
        value = await coro
    except asyncio.CancelledError:
        raise
    except BaseException as error:
        await _js_left_running(error)
        if not (isinstance(error, TypeError) and str(error).startswith("ts2py: ")):
            _js_rejected_late()
        raise
    await _js_left_running(None)
    _js_rejected_late()
    return value


def _js_rejected_late():
    import asyncio

    late = getattr(asyncio.get_running_loop(), "_js_rejected", None)
    if late:
        raise TypeError(_JS_UNOBSERVED) from late[0]


def _js_quiet(loop, task):
    outs = loop._js_members.get(task)
    if not outs or task in loop._js_reacted:
        return False
    for out in outs:
        if not out.done():
            return False
    return not _js_is_kept(task.get_coro())


_JS_LEFT_RUNNING: _Final = (
    "ts2py: a kept call that leaves work running when its boundary answers is outside the subset"
    " (Node runs that work on after the caller resumes; a synchronous caller cannot)"
)


async def _js_left_running(error):
    import asyncio

    me = asyncio.current_task()
    rest = [task for task in asyncio.all_tasks() if task is not me]
    if not rest:
        return
    loop = asyncio.get_running_loop()
    quiet = True
    for task in rest:
        if not _js_quiet(loop, task):
            quiet = False
            break
    for task in rest:
        task.cancel()
    await asyncio.wait(rest)
    for task in rest:
        if not task.cancelled():
            task.exception()
    if quiet or (isinstance(error, TypeError) and str(error).startswith("ts2py: ")):
        return
    raise TypeError(_JS_LEFT_RUNNING)


@_mypyc_attr(native_class=False)
class _JsMacrotask:

    def __init__(self, loop, callback, args, handle, pending=None, context=None):
        self.loop = loop
        self.callback = callback
        self.args = args
        self.handle = handle
        self.pending = pending
        self.context = context

    def __call__(self):
        if self.handle is not None and self.handle.cancelled():
            if self.pending is not None:
                self.pending.discard(self.handle)
            return
        for ready in self.loop._ready:
            if not ready.cancelled() and not isinstance(ready._callback, _JsMacrotask):
                self.loop.call_soon(self, context=self.context)
                return
        if self.pending is not None:
            self.pending.discard(self.handle)
        self.callback(*self.args)


_JS_FOREIGN_LOOP: _Final = (
    "ts2py: a kept body on an event loop that is not asyncio's own (a BaseEventLoop) is outside"
    " the subset (the turns its tasks take are not known to be asyncio's, so JS job order is not"
    " known to hold on it)"
)


def _js_jobs_first(loop):
    if getattr(loop, "_js_jobs_first", False):
        return
    import types

    loop.call_at = types.MethodType(_js_jobs_call_at, loop)
    loop._add_callback = types.MethodType(_js_jobs_add_callback, loop)
    loop._add_callback_signalsafe = types.MethodType(_js_jobs_add_signal, loop)
    loop.call_soon_threadsafe = types.MethodType(_js_jobs_call_soon_threadsafe, loop)
    loop.run_in_executor = types.MethodType(_js_jobs_run_in_executor, loop)
    loop._js_threads = [0]
    loop._js_io_pending = set()
    loop._js_members = {}
    loop._js_reacted = set()
    loop._js_rejected = []
    loop._js_jobs_first = True


def _js_jobs_run_in_executor(loop, executor, func, *args):
    import asyncio

    future = asyncio.BaseEventLoop.run_in_executor(loop, executor, func, *args)
    count = loop._js_threads
    count[0] += 1
    future.add_done_callback(lambda _done: count.__setitem__(0, count[0] - 1))
    return future


def _js_jobs_call_at(loop, when, callback, *args, context=None):
    import asyncio

    fire = _JsMacrotask(loop, callback, args, None, None, context)
    handle = asyncio.BaseEventLoop.call_at(loop, when, fire, context=context)
    fire.handle = handle
    return handle


def _js_jobs_call_soon_threadsafe(loop, callback, *args, context=None):
    import asyncio

    fire = _JsMacrotask(loop, callback, args, None, None, context)
    handle = asyncio.BaseEventLoop.call_soon_threadsafe(loop, fire, context=context)
    fire.handle = handle
    return handle


def _js_jobs_add_signal(loop, handle):
    import asyncio

    if handle.cancelled():
        return
    fire = _JsMacrotask(loop, handle._run, (), handle)
    loop._ready.append(asyncio.Handle(fire, (), loop))
    loop._write_to_self()


def _js_jobs_add_callback(loop, handle):
    import asyncio

    if handle.cancelled():
        return
    pending = loop._js_io_pending
    if handle in pending:
        return
    pending.add(handle)
    fire = _JsMacrotask(loop, handle._run, (), handle, pending)
    loop._ready.append(asyncio.Handle(fire, (), loop))


_JS_DONE: _Final = object()


def _js_eager_factory():
    import asyncio

    return getattr(asyncio, "eager_task_factory", _js_eager_311)


def _js_eager_311(loop, coro, name=None, context=None):
    import asyncio
    import contextvars

    if not loop.is_running():
        return asyncio.Task(coro, loop=loop, name=name, context=context)
    tasks = asyncio.tasks
    task = tasks._PyTask.__new__(tasks._PyTask)
    asyncio.futures._PyFuture.__init__(task, loop=loop)
    if task._source_traceback:
        del task._source_traceback[-1]
    if not asyncio.iscoroutine(coro):
        task._log_destroy_pending = False
        raise TypeError(f"a coroutine was expected, got {coro!r}")
    task._name = f"Task-{tasks._task_name_counter()}" if name is None else str(name)
    task._num_cancels_requested = 0
    task._must_cancel = False
    task._fut_waiter = None
    task._coro = coro
    task._context = contextvars.copy_context() if context is None else context
    tasks._register_task(task)
    current = tasks.current_task(loop)
    if current is not None:
        tasks._leave_task(loop, current)
    try:
        task._context.run(task._Task__step)
    finally:
        if current is not None:
            tasks._enter_task(loop, current)
    return task


_JS_HOST_LOOPS: list = []
_JS_KEPT_MODULES: set = {__name__}


def _js_kept_module(name):
    _JS_KEPT_MODULES.add(name)
    return _JS_UNDEFINED


def _js_is_kept(coro):
    frame = getattr(coro, "cr_frame", None)
    if frame is not None:
        return frame.f_globals.get("__name__") in _JS_KEPT_MODULES
    return type(coro).__module__ in _JS_KEPT_MODULES


@_mypyc_attr(native_class=False)
class _JsHostLoop:

    def __init__(self):
        import weakref

        self.jobs = 0
        self.count = 0
        self.waits = {}
        self.kept = weakref.WeakSet()
        self.driven = weakref.WeakKeyDictionary()
        self.queue = []
        self.epoch = None
        self.weak = weakref.ref

    def of_host(self, future):
        if future in self.kept:
            return False
        driven = self.driven.get(future)
        if driven is not None:
            return driven.waited
        return True

    def quiet(self):
        if self.jobs:
            return False
        for promise in self.waits.values():
            if promise.done() and not self.of_host(promise):
                return False
        return True

    def wait(self, future):
        self.count += 1
        self.waits[self.count] = future
        return self.count

    def arrived(self, future):
        if self.same(future) or (not self.queue and self.quiet()):
            self.observe(future)
            return None
        token = [future]
        self.queue.append(token)
        return token

    def may_go(self, token):
        if self.queue[0] is not token:
            return False
        if self.same(token[0]) or self.quiet():
            del self.queue[0]
            self.observe(token[0])
            return True
        return False

    def same(self, future):
        return self.epoch is not None and self.epoch() is future

    def observe(self, future):
        self.epoch = self.weak(future)

    def leave(self, token):
        for at, queued in enumerate(self.queue):
            if queued is token:
                del self.queue[at]
                break


def _js_host(loop):
    if getattr(loop, "_js_jobs_first", False):
        return None
    if not _JS_HOST_LOOPS:
        import weakref

        _JS_HOST_LOOPS.append(weakref.WeakKeyDictionary())
    import asyncio

    if not isinstance(loop, asyncio.BaseEventLoop):
        raise TypeError(_JS_FOREIGN_LOOP)
    state = _JS_HOST_LOOPS[0].get(loop)
    if state is None:
        state = _JsHostLoop()
        _JS_HOST_LOOPS[0][loop] = state
    return state


@_mypyc_attr(native_class=False)
class _JsDriven:

    def __init__(self, host, coro):
        self.host = host
        self.coro = coro
        self.waited = False
        self.turn = False

    def __await__(self):
        return self

    def __iter__(self):
        return self

    def __next__(self):
        return self.send(None)

    def resumed(self):
        if self.turn:
            self.turn = False
            self.host.jobs -= 1

    def yielded(self, value):
        if value is None:
            self.turn = True
            self.host.jobs += 1
        else:
            self.waited = True
        return value

    def send(self, value):
        self.resumed()
        return self.yielded(self.coro.send(value))

    def throw(self, *args):
        self.resumed()
        return self.yielded(self.coro.throw(*args))

    def close(self):
        self.resumed()
        self.coro.close()


async def _js_drive(driven):
    return await driven


@_mypyc_attr(native_class=False)
class _JsWake:

    def __init__(self, host, key, callback):
        self.host = host
        self.key = key
        self.callback = callback
        self.done = None
        self.token = None

    def __call__(self, done=None):
        host = self.host
        if self.done is None:
            self.done = done
            del host.waits[self.key]
            if not host.of_host(done):
                self.callback(done)
                return
            self.token = host.arrived(done)
            if self.token is None:
                self.callback(done)
                return
        elif host.may_go(self.token):
            self.callback(self.done)
            return
        self.done.get_loop().call_soon(self)


def _js_react(future, callback):
    host = _js_host(future.get_loop())
    if host is None:
        future.add_done_callback(callback)
    elif future.done():
        host.jobs += 1

        def job(done):
            host.jobs -= 1
            callback(done)

        future.add_done_callback(job)
    else:
        future.add_done_callback(_JsWake(host, host.wait(future), callback))


def _js_soon(loop, callback):
    host = _js_host(loop)
    if host is None:
        loop.call_soon(callback)
        return

    def job():
        host.jobs -= 1
        callback()

    host.jobs += 1
    loop.call_soon(job)


def _js_future(loop):
    out = loop.create_future()
    host = _js_host(loop)
    if host is not None:
        host.kept.add(out)
    return out


def _js_task(coro, kept):
    import asyncio

    loop = asyncio.get_running_loop()
    host = _js_host(loop)
    if host is None:
        return _js_eager_factory()(loop, coro)
    if kept is None:
        kept = _js_is_kept(coro)
    if kept:
        task = _js_eager_factory()(loop, coro)
        host.kept.add(task)
        return task
    driven = _JsDriven(host, coro)
    task = _js_eager_factory()(loop, _js_drive(driven))
    host.driven[task] = driven
    return task


def _js_start(coro):
    return _js_task(coro, None)


def _js_promise(value):
    import asyncio

    value = _js_started(value)
    if asyncio.isfuture(value):
        return value
    future = asyncio.get_running_loop().create_future()
    future.set_result(value)
    return future


async def _js_await(value):
    import asyncio

    host = _js_host(asyncio.get_running_loop())
    value = _js_started(value)
    if host is None:
        if asyncio.isfuture(value):
            if not value.done():
                return await value
            await asyncio.sleep(0)
            return value.result()
        await asyncio.sleep(0)
        return value
    if asyncio.isfuture(value) and not value.done():
        return await _js_host_wait(host, value)
    host.jobs += 1
    try:
        await asyncio.sleep(0)
    finally:
        host.jobs -= 1
    if asyncio.isfuture(value):
        return value.result()
    return value


async def _js_host_wait(host, future):
    import asyncio

    failed = None
    value = None
    key = host.wait(future)
    try:
        value = await future
    except Exception as error:  # noqa: BLE001 -- raised again below, once it may be observed
        failed = error
    finally:
        del host.waits[key]
    if host.of_host(future):
        token = host.arrived(future)
        if token is not None:
            try:
                while not host.may_go(token):
                    await asyncio.sleep(0)
            except BaseException:
                host.leave(token)
                raise
    if failed is not None:
        raise failed
    return value


_JS_UNOBSERVED: _Final = (
    "ts2py: a throw that leaves a promise held in a const rejected with nobody observing it is"
    " outside the subset (Node reports a rejection nobody observes and exits)"
)

_JS_UNOBSERVED_PENDING: _Final = (
    "ts2py: a throw that leaves a promise held in a const pending with nobody observing it, on"
    " a host's event loop, is outside the subset (should it reject, Node reports the rejection"
    " and exits, and no boundary is there to refuse it then)"
)


def _js_seen(live, promise):
    for at, held in enumerate(live):
        if held is promise:
            del live[at]
            break
    return promise


def _js_unobserved(live):
    import asyncio

    late = getattr(asyncio.get_running_loop(), "_js_rejected", None)
    refusal = None
    for promise in live:
        if not promise.done():
            if late is None:
                refusal = refusal or _JS_UNOBSERVED_PENDING
            continue
        if not promise.cancelled() and promise.exception() is not None:
            refusal = _JS_UNOBSERVED
            break
    if refusal is not None:
        for held in live:
            held.add_done_callback(_js_retrieve)
        raise TypeError(refusal)
    for promise in live:
        if not promise.done():
            promise.add_done_callback(_JsLate(late))


@_mypyc_attr(native_class=False)
class _JsLate:

    def __init__(self, late):
        self.late = late

    def __call__(self, done):
        if not done.cancelled() and done.exception() is not None:
            self.late.append(done.exception())


def _js_retrieve(done):
    if not done.cancelled():
        done.exception()


def _js_settle_like(target, source):
    if source.cancelled():
        target.cancel()
    elif source.exception() is not None:
        target.set_exception(source.exception())
    else:
        target.set_result(source.result())


def _js_resolve(target, value):
    import asyncio

    value = _js_started(value)
    if asyncio.isfuture(value):
        source = value

        def job():
            _js_react(source, lambda done: _js_settle_like(target, done))

        _js_soon(asyncio.get_running_loop(), job)
    else:
        target.set_result(value)


def _js_started(value):
    import asyncio

    if asyncio.iscoroutine(value):
        return _js_start(value)
    return value


def _js_then(promise, on_fulfilled, on_rejected):
    import asyncio

    loop = asyncio.get_running_loop()
    out = _js_future(loop)
    promise = _js_promise(promise)
    reacted = getattr(loop, "_js_reacted", None)
    if reacted is not None:
        reacted.add(promise)

    def reaction(done):
        if done.cancelled():
            out.cancel()
            return
        error = done.exception()
        handler = on_rejected if error is not None else on_fulfilled
        if handler is None:
            _js_settle_like(out, done)
            return
        try:
            answer = handler(error if error is not None else done.result())
        except Exception as thrown:  # noqa: BLE001 -- a handler's throw rejects the promise
            out.set_exception(thrown)
            return
        _js_resolve(out, answer)

    _js_react(promise, reaction)
    return out


def _js_finally(promise, on_finally):

    def then_finally(value):
        return _js_then(_js_promise(_js_started(on_finally())), lambda *_: value, None)

    def catch_finally(error):
        def thrower(*_):
            raise error

        return _js_then(_js_promise(_js_started(on_finally())), thrower, None)

    return _js_then(promise, then_finally, catch_finally)


def _js_combine(items, kind):
    import asyncio

    loop = asyncio.get_running_loop()
    out = _js_future(loop)
    members = [_js_promise(item) for item in items]
    book = getattr(loop, "_js_members", None)
    if book is not None:
        for member in members:
            book.setdefault(member, []).append(out)
    values = [None] * len(members)
    left = [len(members)]
    if not members and kind != "race":
        out.set_result([])
        return out
    for at, member in enumerate(members):

        def reaction(done, at=at):
            if done.cancelled():
                if not out.done():
                    out.cancel()
                return
            error = done.exception()
            if kind == "race":
                if not out.done():
                    _js_settle_like(out, done)
                return
            if kind == "all":
                if error is not None:
                    if not out.done():
                        out.set_exception(error)
                    return
                values[at] = done.result()
            elif error is not None:
                values[at] = {"status": "rejected", "reason": error}
            else:
                values[at] = {"status": "fulfilled", "value": done.result()}
            left[0] -= 1
            if left[0] == 0 and not out.done():
                out.set_result(values)

        _js_react(member, reaction)
    return out


def _js_promise_all(items):
    return _js_combine(items, "all")


def _js_promise_all_settled(items):
    return _js_combine(items, "settled")


def _js_promise_race(items):
    return _js_combine(items, "race")


async def _js_anext(iterator):
    return await iterator.__anext__()


async def _js_aclose(aclose):
    return await aclose()


@_mypyc_attr(native_class=False)
class _JsForAwait:

    def __init__(self, iterable, call):
        self.items = None
        self.iterator = None
        if isinstance(iterable, list):
            self.items = iter(list(iterable))
        elif hasattr(iterable, "__aiter__"):
            self.iterator = iterable.__aiter__()
        elif iterable is None or iterable is _JS_UNDEFINED:
            raise _JsTypeError(
                "Cannot read properties of "
                + _js_str(iterable)
                + " (reading 'Symbol(Symbol.asyncIterator)')"
            )
        elif isinstance(iterable, (str, _JsMap, _JsSet)) or (
            hasattr(iterable, "__iter__") and not isinstance(iterable, dict)
        ):
            raise TypeError(
                "ts2py: for await over " + type(iterable).__name__ + " is outside the subset"
            )
        else:
            raise _JsTypeError(
                str(call) + " is not a function or its return value is not async iterable"
            )
        self.ended = False

    async def __aenter__(self):
        return self

    async def __aexit__(self, kind, thrown, trace):
        await self.close(thrown)
        return False

    async def next(self):
        if self.items is not None:
            try:
                item = next(self.items)
            except StopIteration:
                self.ended = True
                await _js_await(None)
                await _js_await(None)
                return _JS_DONE
            member = _js_promise(item)
            try:
                await _js_await(member)
            except BaseException:
                if not member.done() or member.cancelled():
                    raise
            await _js_await(None)
            if member.exception() is not None:
                self.ended = True
            return member.result()
        step = _js_task(_js_anext(self.iterator), False)
        try:
            return await _js_await(step)
        except StopAsyncIteration:
            self.ended = True
            return _JS_DONE
        except BaseException:
            self.ended = True
            raise

    async def close(self, thrown):
        if self.ended:
            return
        self.ended = True
        if isinstance(thrown, GeneratorExit):
            return
        if self.items is not None:
            await _js_await(None)
            return
        aclose = getattr(self.iterator, "aclose", None)
        if aclose is None:
            return
        try:
            await _js_await(_js_task(_js_aclose(aclose), False))
        except Exception:  # what closing raises: see the docstring
            if thrown is None:
                raise

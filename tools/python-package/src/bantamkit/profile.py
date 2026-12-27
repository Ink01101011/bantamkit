"""Layer 4 — named tunable profiles: policy numbers live in the asset pack, not in code.

#316 J105-PT33: compiled from `runtime-ts/src/profile.ts` by crabpot (`_generated/profile.py`). A
profile is read by the pack's YAML reader (`runtime-ts/src/contractdoc.ts`, `parseAssetDocument`),
not by PyYAML: YAML outside its subset raises `ContractParseError`, a `BantamError` naming the line.
This module keeps the public names and their Python types.
"""

from __future__ import annotations

from ._generated import profile as _profile
from ._generated._crabpot_adapters import PyUnicodeDecodeError
from ._generated.errors import BantamError as BantamError

__all__ = ["REQUIRED", "BantamError", "default", "default_float", "load_profile"]

#: The keys every profile must hold, section by section.
REQUIRED = {section: tuple(keys) for section, keys in _profile.REQUIRED.items()}


def load_profile(name: str = "default") -> dict:
    """The profile asset `profiles/<name>.yaml`, read on every call."""
    try:
        return _profile.load_profile(name)
    except PyUnicodeDecodeError as error:
        raise error.python_error from None


def default(section: str, key: str) -> int:
    """The default profile's count at `section`, `key`."""
    try:
        return _profile.profile_default(section, key)
    except PyUnicodeDecodeError as error:
        raise error.python_error from None


def default_float(section: str, key: str) -> float:
    """The same lookup for the numbers that are fractions, not counts."""
    try:
        return float(_profile.profile_default_float(section, key))
    except PyUnicodeDecodeError as error:
        raise error.python_error from None

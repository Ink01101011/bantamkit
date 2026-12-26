"""The Agent Skills file (#206, X9): parse, validate, hash, render, atomic write, undo.

**Generated, not hand-written (#316 G6, J94-4).** Every rule is `bantamkit/_generated/skillfile.py`,
compiled from `runtime-ts/src/skillfile.ts` by crabpot (`docs/porting.md`, *Generated
modules*); the TypeScript is the documentation (the directory shape, THE HASH, the frontmatter
reader and what it refuses, the temp-then-rename writes, `skills-state.json`). This module is
the SHIM: it keeps the Python surface the hand-written module had, converted at every crossing:

- `SkillDoc` is the dataclass it was; the generated functions take and answer the record as a
  dict, and a metadata value the frontmatter codec holds as a `PyScalar` (`1`, `yes`, a date)
  is the Python value it stands for (`factcodec.native_value`), as PyYAML answered it.
- Paths are taken as `str` or `os.PathLike` and answered as `Path` where they were
  (`skills_root`, `backup_dir`, `replace_dir_atomic`, ...).
- `SkillFileError` is a `ValueError` as before, raised for the generated module's own; a
  `TypeError` Node's fs throws (a NUL in a path, owner ruling 2026-11-29: Python as Node) is a
  plain `TypeError` with Node's sentence and its `code`.
- The four seams `_write`, `_fsync`, `_rename` and `_temp` are module attributes a test or the
  conformance reference replaces, as before: the generated `seams` table calls whatever they
  are when it runs.
- `history_add` refuses a version that is no Python `int` (a `bool`, a `float`, `None`) with
  the sentence it spoke, before the generated check (which JS numbers cannot reach).

The frontmatter is read with the generated fact-file codec alone (`parseFrontmatterCodec`),
with no PyYAML fallback: owner rulings 2026-11-29 (J94-1 items 1-9: the port refuses what PyYAML
refused) and 2026-11-30 (J94-2's five frontmatter divergences: Python as Node).
"""

from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from crabpot_runtime import _JsTypeError

from bantamkit._generated import skillfile as _g
from bantamkit._generated.pyyaml import PyScalar as _PyScalar
from bantamkit.storage.retention import parse_now  # noqa: F401 - the surface it had

__all__ = [
    "ABSENT_MARKER",
    "BODY_MAX_LINES",
    "DESC_MAX",
    "GENERIC_NAMES",
    "HASH_KEY",
    "KEY_PREFIX",
    "NAME_MAX",
    "SKILL_FILE",
    "STATE_NAME",
    "STATE_VERSION",
    "SkillDoc",
    "SkillFileError",
    "TEMP_TRIES",
    "backup_absent",
    "backup_dir",
    "backup_root",
    "backup_stamp",
    "body_lines",
    "canonical_hash",
    "has_steps",
    "history_add",
    "is_edited",
    "parse_skill",
    "project_skills_root",
    "read_state",
    "render",
    "replace_dir_atomic",
    "rewrite_dir_atomic",
    "skills_root",
    "stamp",
    "state_bytes",
    "state_path",
    "undo",
    "update_state",
    "validate",
    "write_dir_atomic",
    "write_state",
    "yaml_quote",
]

NAME_MAX = _g.NAME_MAX
DESC_MAX = _g.DESC_MAX
BODY_MAX_LINES = _g.BODY_MAX_LINES
GENERIC_NAMES = tuple(_g.GENERIC_NAMES)
HASH_KEY = _g.HASH_KEY
KEY_PREFIX = _g.KEY_PREFIX
SKILL_FILE = _g.SKILL_FILE
ABSENT_MARKER = _g.ABSENT_MARKER
STATE_NAME = _g.STATE_NAME
STATE_VERSION = _g.STATE_VERSION
TEMP_TRIES = _g.TEMP_TRIES


class SkillFileError(ValueError):
    """A skill file or directory is not what it must be; the message is the sentence."""


@dataclass
class SkillDoc:
    name: str
    description: str
    metadata: dict[str, Any] = field(default_factory=dict)
    body: str = ""


def _raise_python(e: BaseException) -> None:
    """The generated module's raise as the Python surface's: its `SkillFileError` (and the
    `Taken` refusal, one of them) as this module's, a JS `TypeError` as a plain one."""
    if isinstance(e, _g.SkillFileError):
        raise SkillFileError(str(e)) from None
    if isinstance(e, _JsTypeError):
        error = TypeError(str(e))
        code = e.__dict__.get("code")
        if code is not None:
            error.code = code  # type: ignore[attr-defined]
        raise error from None
    raise e


def _native(value: Any) -> Any:
    """A metadata value as the Python value it stands for (a `PyScalar` converted, a list or a
    mapping element by element); one the codec holds that has none stays as it is."""
    if value is None or type(value) is str:
        return value
    if isinstance(value, list):
        return [_native(v) for v in value]
    if isinstance(value, dict):
        return {k: _native(v) for k, v in value.items()}
    if isinstance(value, _PyScalar):
        from bantamkit.memory.factcodec import native_value

        try:
            return native_value(value)
        except Exception:  # noqa: BLE001 - no exact Python value: the codec's own
            return value
    return value


def _doc_out(d: Any) -> SkillDoc:
    meta = d["metadata"]
    if meta and not all(type(v) is str for v in meta.values()):
        meta = {k: _native(v) for k, v in meta.items()}
    return SkillDoc(d["name"], d["description"], meta, d["body"])


def _doc_in(doc: SkillDoc) -> dict[str, Any]:
    return {
        "name": doc.name,
        "description": doc.description,
        "metadata": doc.metadata,
        "body": doc.body,
    }


def _call(fn: Callable[..., Any], *args: Any) -> Any:
    try:
        return fn(*args)
    except (_g.SkillFileError, _JsTypeError) as e:
        _raise_python(e)
        raise


# ---------------------------------------------------------------------------- parse


def parse_skill(text: str) -> SkillDoc:
    """A `SkillDoc` from SKILL.md text; `SkillFileError` when it has no X9 shape at all."""
    return _doc_out(_call(_g.parse_skill, text))


def body_lines(body: str) -> int:
    """Lines in a (stripped) body; an empty body has none."""
    return _g.body_lines(body)


def has_steps(body: str) -> bool:
    """A `## Steps` heading followed by at least one non-blank line before the next `#`/`##`."""
    return _g.has_steps(body)


def validate(doc: SkillDoc, dirname: str | None = None) -> list[str]:
    """Every broken X9 rule, in a fixed order, one fixed sentence each; `[]` is valid."""
    return list(_g.validate(_doc_in(doc), dirname))


# ----------------------------------------------------------------------------- hash


def canonical_hash(text: str) -> str:
    """SHA-256 hex over `text` with every frontmatter `bantamkit-sha256:` value blanked (R8)."""
    return _g.canonical_hash(text)


def is_edited(text: str) -> bool:
    """True when the stored hash is missing or differs from the recomputed one."""
    return _call(_g.is_edited, text)


def stamp(text: str, metadata_updates: dict[str, str]) -> str:
    """`text` re-rendered with `metadata_updates` set, then its hash restamped."""
    return _call(_g.stamp, text, metadata_updates)


# --------------------------------------------------------------------------- render


def yaml_quote(s: str) -> str:
    """A YAML double-quoted scalar on one line that PyYAML and the port both read back as `s`."""
    return _g.yaml_quote(s)


def render(doc: SkillDoc) -> str:
    """SKILL.md text: `name`, `description`, `metadata` (keys sorted, values double-quoted),
    one blank line, the body, a trailing newline."""
    return _call(_g.render, _doc_in(doc))


# ------------------------------------------------------------------------ the writes
# Seams: tests and the conformance reference replace these to inject a failure at a step. The
# generated `seams` table calls each through this module, so a replacement here is the one the
# generated writes call (and the generated `write` calls `_fsync` the same way).

_SEAMS = dict(_g.seams)
_fsync: Callable[[int], Any] = _SEAMS["fsync"]
_write: Callable[[str, Any], Any] = _SEAMS["write"]
_rename: Callable[[str, str], Any] = _SEAMS["rename"]
_temp: Callable[[Any, str], str] = _SEAMS["temp"]


def _seam_fsync(fd: int) -> Any:
    return _fsync(fd)


def _seam_write(path: str, data: Any) -> Any:
    return _write(path, data)


def _seam_rename(src: str, dst: str) -> Any:
    return _rename(src, dst)


def _seam_temp(target: str, kind: str) -> str:
    return _temp(target, kind)


_g.seams.update(fsync=_seam_fsync, write=_seam_write, rename=_seam_rename, temp=_seam_temp)


def _fs(p: Path | str) -> str:
    return os.fspath(p)


def write_dir_atomic(target: Path | str, files: dict[str, bytes]) -> None:
    """A new skill directory at `target`, or nothing at all."""
    _call(_g.write_dir_atomic, _fs(target), files)


def rewrite_dir_atomic(target: Path | str, files: dict[str, bytes]) -> None:
    """The existing directory `target` replaced by `files` in one rename, no backup (#244)."""
    _call(_g.rewrite_dir_atomic, _fs(target), files)


def backup_stamp(now: str) -> str:
    """`2026-10-27T12:00:00.500Z` -> `20261027T120000.500Z`: a directory name on every platform."""
    return _call(_g.backup_stamp, now)


def backup_absent(backup_root: Path | str, name: str, now: str) -> Path:
    """A backup saying "nothing was here", taken before an install; `undo` then removes."""
    return Path(_call(_g.backup_absent, _fs(backup_root), name, now))


def backup_dir(backup_root: Path | str, target: Path | str, now: str) -> Path:
    """A copy of the live skill dir under `<backup_root>/<name>/<stamp>/`."""
    return Path(_call(_g.backup_dir, _fs(backup_root), _fs(target), now))


def replace_dir_atomic(
    target: Path | str, files: dict[str, bytes], backup_root: Path | str, now: str
) -> Path:
    """The live skill backed up, then replaced by `files` in one rename; the backup's path."""
    return Path(_call(_g.replace_dir_atomic, _fs(target), files, _fs(backup_root), now))


def undo(backup_root: Path | str, name: str, target: Path | str) -> str:
    """Put back the newest backup of `name` at `target` and spend it; one sentence."""
    return _call(_g.undo, _fs(backup_root), name, _fs(target))


def history_add(skill_dir: Path | str, version: int) -> None:
    """The live SKILL.md copied to `references/history/v<version>.md`, before a change."""
    if isinstance(version, bool) or not isinstance(version, int):
        raise SkillFileError(f"version must be a whole number from 1, not {version}")
    _call(_g.history_add, _fs(skill_dir), version)


# ---------------------------------------------------------------------------- paths


def skills_root(home: Path | str) -> Path:
    return Path(_g.skills_root(_fs(home)))


def project_skills_root(top: Path | str) -> Path:
    return Path(_g.project_skills_root(_fs(top)))


def backup_root(home: Path | str) -> Path:
    return Path(_g.backup_root(_fs(home)))


def state_path(home: Path | str) -> Path:
    return Path(_g.state_path(_fs(home)))


def read_state(home: Path | str) -> dict[str, Any]:
    """`skills-state.json`, or an empty version-1 state when there is none; a file that is not
    a version-1 state is REFUSED, never treated as empty."""
    return _call(_g.read_state, _fs(home))


def state_bytes(state: dict[str, Any]) -> bytes:
    return bytes(_call(_g.state_bytes, state))


def write_state(home: Path | str, state: dict[str, Any]) -> None:
    """The state written temp-then-rename under the storage lock; `version` forced to 1."""
    _call(_g.write_state, _fs(home), state)


def update_state(
    home: Path | str, change: Callable[[dict[str, Any]], dict[str, Any] | None]
) -> dict[str, Any]:
    """Read, change and write the state under ONE hold of the lock; the state written."""
    return _call(_g.update_state, _fs(home), change)

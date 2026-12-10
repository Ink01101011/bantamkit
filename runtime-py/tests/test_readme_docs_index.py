"""The README's documentation index links every page directly under `docs/` (#334).

The README's table of contents says the index holds "Every page under `docs/`", and five pages
(record-vs-pointer, repomap, roadmap-agent-stack, roadmap-toolbox, touch) plus `storage.md` had
fallen out of it unnoticed. This holds the claim to the tracked tree: a page added to `docs/`
without a row turns this red and names it. Subdirectories (`docs/superpowers/`, `docs/eval-data/`)
are design notes and data, not runbook pages, and are not listed.
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]


def _index_rows() -> str:
    text = (REPO / "README.md").read_text(encoding="utf-8")
    start = text.index("## 📚 Documentation")
    end = text.index("\n## ", start + 1)
    return text[start:end]


def test_the_readme_docs_index_links_every_top_level_docs_page() -> None:
    tracked = subprocess.run(
        ["git", "ls-files", "-z", "--", "docs"], cwd=REPO, capture_output=True, check=True
    ).stdout.decode("utf-8")
    pages = sorted(
        rel for rel in tracked.split("\0") if re.fullmatch(r"docs/[^/]+\.md", rel)
    )
    assert pages, "git tracks no page directly under docs/, so this check would hold nothing"
    index = _index_rows()
    missing = [rel for rel in pages if f"]({rel})" not in index]
    assert not missing, (
        "README.md's documentation index (\"Every page under `docs/`\") has no row for:\n  "
        + "\n  ".join(missing)
    )

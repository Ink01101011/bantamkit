#!/usr/bin/env bash
#
# tools/release/stage-runtime.sh -- the pinned crabpot-runtime wheel, checked, in a directory of
# its own (#375, J105-S2A).
#
# bantamkit's generated modules run on the package `crabpot-runtime`. The release scripts beside
# this one take it from the pin (tools/crabpot/crabpot-runtime.pin.txt) and never from an index:
# this copies the wheel the pin names out of the wheelhouse, without network, and refuses one
# whose hash is not the pin's. tools/crabpot/provision.sh puts it into the wheelhouse.
#
# USAGE   tools/release/stage-runtime.sh PYTHON DIR [PIN]
#   PYTHON  an interpreter with pip      DIR  where the wheel goes (made when missing)
#   PIN     the pin file; default: the one of this checkout
# The wheelhouse: ${BANTAMKIT_WHEELHOUSE:-~/.cache/bantamkit-offline/wheelhouse}.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ $# -lt 2 ] || [ $# -gt 3 ]; then echo "usage: stage-runtime.sh PYTHON DIR [PIN]" >&2; exit 2; fi
PIN="${3:-$SCRIPT_DIR/../crabpot/crabpot-runtime.pin.txt}"
WHEELHOUSE="${BANTAMKIT_WHEELHOUSE:-$HOME/.cache/bantamkit-offline/wheelhouse}"
[ -f "$PIN" ] || { echo "stage-runtime.sh: no pin at $PIN" >&2; exit 1; }

mkdir -p "$2"
"$1" -m pip download --quiet --disable-pip-version-check --no-index --no-deps --only-binary :all: \
  --find-links "$WHEELHOUSE" --require-hashes -r "$PIN" -d "$2" || {
    echo "stage-runtime.sh: the pinned runtime is not in $WHEELHOUSE ($(cat "$PIN")); run tools/crabpot/provision.sh" >&2
    exit 1
  }

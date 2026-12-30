#!/bin/bash
# Puts what pin.json names where an offline build finds it, from local clones, without network.
# From a crabpot clone:
#   (a) the compiler, the git dependency of the host crate, into the cargo home (CARGO_HOME, else ~/.cargo);
#   (b) the crabpot-runtime wheel into <cache>/wheelhouse.
# From a clone of a package in pin.json's `packages` (their npm packages hold no TypeScript):
#   (c) its sources into <cache>/sources/<name>-<rev>, where regen.py reads them;
#   (d) ex-workflow and octopick: the package, built and packed into <cache>/npm. ex-workflow with the clone's
#       own node_modules, for an install without the network (`npm install --no-save` in runtime-ts).
#       octopick with them too, or, with =fetch, with what `npm ci` installs (network): it is not on npm, and
#       runtime-ts's lock holds the integrity of this tarball, so `npm cache add` of it comes before `npm ci`.
#       This step for octopick goes once the package is on npm.
# Another rev or another hash is refused. It can be run again.
# The crates.io dependencies of the host crate must be in the cargo home already.
# To move a package's pin: write the new rev into pin.json, run this, write the content hash it names into pin.json, run it again, then regen.py. A package on npm also has its npm_integrity there.
set -euo pipefail

usage="usage: provision.sh [--source <crabpot clone>] [--source <package>=<clone>|fetch]... [--cache <dir>] [--manifest <host crate's Cargo.toml>]
  --source    a crabpot clone (default: \$CRABPOT_SOURCE), or a package of pin.json and its clone;
              <package>=fetch takes the pinned commit from the package's url (network)
  --cache     default: ~/.cache/bantamkit-offline
  --manifest  default: ../crabpot-bantamkit/Cargo.toml beside this script's folder"
here=$(cd "$(dirname "$0")" && pwd)
source=${CRABPOT_SOURCE:-}
packages=()
cache=$HOME/.cache/bantamkit-offline
manifest=$here/../crabpot-bantamkit/Cargo.toml
python=${CRABPOT_PYTHON:-python3}
cargo=$(command -v cargo || echo "$HOME/.cargo/bin/cargo")
refuse() { echo "provision: $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case $1 in
    --source | --cache | --manifest)
      [ $# -ge 2 ] || { echo "$usage" >&2; exit 64; }
      case $1=$2 in --source=[!/.]*=*) packages+=("$2") ;; --source=*) source=$2 ;; --cache=*) cache=$2 ;; --manifest=*) manifest=$2 ;; esac
      shift 2 ;;
    -h | --help) echo "$usage"; exit 0 ;;
    *) echo "$usage" >&2; exit 64 ;;
  esac
done
[ -n "$source" ] || [ ${#packages[@]} -gt 0 ] || { echo "$usage" >&2; exit 64; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

package_pin() {
  "$python" -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["packages"][sys.argv[2]][sys.argv[3]])' "$here/pin.json" "$1" "$2" 2>/dev/null ||
    refuse "pin.json does not pin the package $1"
}
tree_sha() { "$python" -I -B -c 'import sys; sys.path.insert(0, sys.argv[1]); import pathlib, regen; print(regen.tree_sha256(pathlib.Path(sys.argv[2])))' "$here" "$1"; }

package() { # <name> <clone or "fetch">
  local name=$1 clone=$2 url rev want got dest tarball build fetched=
  url=$(package_pin "$name" url)
  rev=$(package_pin "$name" rev)
  want=$(package_pin "$name" sha256)
  if [ "$clone" = fetch ]; then
    fetched=1
    clone=$tmp/clone-$name
    git init -q "$clone"
    git -C "$clone" fetch -q --depth 1 "$url" "$rev" || refuse "could not fetch $rev from $url"
  else
    clone=$(cd "$clone" && pwd) || refuse "no such folder: --source $name=$2"
  fi
  git -C "$clone" cat-file -e "$rev^{commit}" 2>/dev/null || refuse "$clone does not hold the pinned commit $rev"

  # from the pinned commit (never the clone's working tree), checked before anything is written
  mkdir -p "$tmp/$name" "$tmp/sources/$name"
  git -C "$clone" -c core.autocrlf=false archive "$rev" | tar x -C "$tmp/$name"
  cp -R "$tmp/$name/src" "$tmp/$name/LICENSE" "$tmp/$name/package.json" "$tmp/sources/$name"
  got=$(tree_sha "$tmp/sources/$name")
  [ "$got" = "$want" ] || refuse "$name at $rev has the content hash $got, pin.json has $want"
  dest=$cache/sources/$name-$rev
  if [ -e "$dest" ]; then
    [ "$(tree_sha "$dest")" = "$want" ] || refuse "$dest exists with another content; it is left as it is"
  else
    mkdir -p "$cache/sources"
    rm -rf "$dest.part"
    cp -R "$tmp/sources/$name" "$dest.part" && mv "$dest.part" "$dest"
  fi
  echo "provision: $name $rev is in $dest ($want)"

  case $name in
    ex-workflow) build=tsup ;;
    octopick) build=tsc ;;
    *) return 0 ;;
  esac
  if [ -x "$clone/node_modules/.bin/$build" ]; then
    ln -s "$clone/node_modules" "$tmp/$name/node_modules"
  elif [ "$name" = octopick ] && [ -n "$fetched" ]; then
    (cd "$tmp/$name" && npm ci --ignore-scripts --no-audit --no-fund) >"$tmp/deps.log" 2>&1 ||
      { tail -20 "$tmp/deps.log" >&2; refuse "the dependencies of $name could not be installed"; }
  else
    refuse "$name is not packed: $clone has no node_modules with $build (install its dependencies there, or use a clone that has them)"
  fi
  rm -rf "$tmp/packed"
  mkdir "$tmp/packed"
  (cd "$tmp/$name" && "node_modules/.bin/$build" && npm pack --ignore-scripts --offline --cache "$tmp/npm" --pack-destination "$tmp/packed") >"$tmp/pack.log" 2>&1 ||
    { tail -20 "$tmp/pack.log" >&2; refuse "$name could not be built and packed"; }
  tarball=$(cd "$tmp/packed" && echo *.tgz)
  dest=$cache/npm/${tarball%.tgz}-$rev.tgz
  mkdir -p "$cache/npm"
  cp "$tmp/packed/$tarball" "$dest.part" && mv "$dest.part" "$dest"
  if [ "$name" = octopick ]; then
    echo "provision: $name is packed (sha256 $("$python" -I -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$dest")); before \`npm ci\` in runtime-ts: npm cache add $dest"
  else
    echo "provision: $name is packed; in runtime-ts: npm install --no-save $dest"
  fi
}
for one in ${packages[@]+"${packages[@]}"}; do package "${one%%=*}" "${one#*=}"; done
[ -n "$source" ] || exit 0

source=$(cd "$source" && pwd) || refuse "no such folder: --source"
[ -f "$manifest" ] || refuse "no host crate at $manifest"

pin() { "$python" -I -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$here/pin.json" "$1"; }
url=$(pin url)
rev=$(pin rev)
version=$(pin version)
runtime_sha=$(pin runtime_sha256)
epoch=$(pin wheel_source_date_epoch)
wheel_sha=$(pin wheel_sha256)
wheel=crabpot_runtime-$version-py3-none-any.whl

# the three files that name the pin must agree
want="crabpot-runtime==$version --hash=sha256:$wheel_sha"
[ "$(cat "$here/crabpot-runtime.pin.txt")" = "$want" ] || refuse "crabpot-runtime.pin.txt does not say what pin.json says: $want"
"$python" -I - "$manifest" "$url" "$rev" <<'PY' || refuse "the host crate does not depend on the pinned compiler"
import pathlib, sys, tomllib

manifest, url, rev = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]
deps = tomllib.loads(manifest.read_text()).get("dependencies", {})
found = [
    (spec.get("git"), spec.get("rev"))
    for name, spec in deps.items()
    if isinstance(spec, dict) and spec.get("package", name) == "crabpot"
]
if found != [(url, rev)]:
    sys.exit(f"provision: {manifest} has {found}, pin.json has {[(url, rev)]}")
lock = manifest.with_name("Cargo.lock")
if not lock.is_file() or f'"git+{url}?rev={rev}#{rev}"' not in lock.read_text():
    sys.exit(f"provision: {lock} does not lock {rev}")
PY
git -C "$source" cat-file -e "$rev^{commit}" 2>/dev/null || refuse "$source does not hold the pinned commit $rev"

# the wheel, from the pinned commit (never the clone's working tree), checked before anything is written
mkdir "$tmp/src" "$tmp/dist"
git -C "$source" archive "$rev" | tar x -C "$tmp/src"
SOURCE_DATE_EPOCH=$epoch "$python" -I -B "$tmp/src/scripts/build-runtime-package.py" --outdir "$tmp/dist" >/dev/null
sha() { "$python" -I -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$1"; }
got=$(sha "$tmp/dist/$wheel") || refuse "the build made no $wheel"
[ "$got" = "$wheel_sha" ] || refuse "$wheel has sha256 $got, pin.json has $wheel_sha"
"$python" -I -c 'import sys,zipfile; t = zipfile.ZipFile(sys.argv[1]).read("crabpot_runtime/__init__.py").decode(); sys.exit(f"RUNTIME_SHA256 = \"{sys.argv[2]}\"" not in t)' \
  "$tmp/dist/$wheel" "$runtime_sha" || refuse "the runtime's RUNTIME_SHA256 is not pin.json's $runtime_sha"
dest=$cache/wheelhouse/$wheel
if [ -e "$dest" ] && [ "$(sha "$dest")" != "$wheel_sha" ]; then
  refuse "$dest exists with another hash; it is left as it is"
fi

# the compiler into the cargo home: git rewrites the URL to the clone; a closed proxy keeps the network out
if ! "$cargo" fetch --offline --locked --manifest-path "$manifest" >/dev/null 2>&1; then
  n=${GIT_CONFIG_COUNT:-0}
  env "GIT_CONFIG_COUNT=$((n + 1))" "GIT_CONFIG_KEY_$n=url.file://$source.insteadOf" "GIT_CONFIG_VALUE_$n=$url" \
    CARGO_NET_GIT_FETCH_WITH_CLI=true CARGO_HTTP_PROXY=http://127.0.0.1:9 \
    HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 \
    "$cargo" fetch --locked --manifest-path "$manifest" ||
    refuse "cargo could not fetch (a crates.io dependency that is not in the cargo home would fail here)"
  "$cargo" fetch --offline --locked --manifest-path "$manifest" || refuse "an offline fetch still fails"
fi

mkdir -p "$cache/wheelhouse"
[ -e "$dest" ] || { cp "$tmp/dist/$wheel" "$dest.part" && mv "$dest.part" "$dest"; }
echo "provision: crabpot $rev is in the cargo home, $dest ($wheel_sha)"

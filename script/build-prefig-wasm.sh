#!/usr/bin/env bash
#
# Build PreFigure's wasm engine from the prefigure repo at a pinned commit and
# put it in vendor/prefigure, where script/copy-static-assets.js serves it from.
#
# The engine is the Rust port of PreFigure compiled to WebAssembly
# (packages/prefig-wasm in https://github.com/davidaustinm/prefigure), in its
# MathJax variant: TeX labels are typeset by the host (the editor's worker
# bundles MathJax), which is what a real build does too, so the preview's labels
# look like the build's. The maintainer's advice is to use this build rather
# than the Python package under Pyodide; it is not published to npm, so it is
# built here and vendored.
#
# Needs: git, cargo with the wasm32-unknown-unknown target, wasm-pack.
#   rustup target add wasm32-unknown-unknown
#   cargo install wasm-pack
#
# Usage: script/build-prefig-wasm.sh [latest | <commit>]
#   latest    the tip of PreFigure's main branch (`npm run update:prefigure`)
#   <commit>  that commit, as a full hash
#   (none)    rebuild the commit already vendored, which vendor/prefigure/BUILD records
# Also sets PREFIG_WASM_VERSION in
# packages/web-editor/src/generators/prefigure/worker/protocol.ts to match.
set -euo pipefail

PREFIGURE_REPO="https://github.com/davidaustinm/prefigure"

root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/vendor/prefigure"
protocol="$root/packages/web-editor/src/generators/prefigure/worker/protocol.ts"
pinned="$(sed -n 's/^commit=//p' "$out/BUILD")"

commit="${1:-$pinned}"
if [ "$commit" = latest ]; then
  commit="$(git ls-remote "$PREFIGURE_REPO" refs/heads/main | cut -f1)"
  [ -n "$commit" ] || { echo "Could not find PreFigure's main branch" >&2; exit 1; }
  if [ "$commit" = "$pinned" ]; then
    echo "PreFigure's engine is already the latest ($commit)."
    exit 0
  fi
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "Cloning prefigure at $commit"
git clone --quiet --filter=blob:none --no-checkout "$PREFIGURE_REPO" "$work/prefigure"
git -C "$work/prefigure" checkout --quiet "$commit"
version="$(sed -n 's/^version *= *"\(.*\)"/\1/p' "$work/prefigure/packages/prefig-wasm/Cargo.toml" | head -n 1)"
[ -n "$version" ] || { echo "Could not read the engine's version" >&2; exit 1; }

echo "Building packages/prefig-wasm $version (MathJax variant) for the web"
# Compiled dependencies are kept in tmp/ (gitignored), so the next update is quicker.
export CARGO_TARGET_DIR="$root/tmp/prefig-wasm-target"
(cd "$work/prefigure/packages/prefig-wasm" && wasm-pack build --target web --out-dir "$work/pkg" --out-name prefig_wasm)

for name in prefig_wasm.js prefig_wasm_bg.wasm; do
  cp "$work/pkg/$name" "$out/$name"
done
{
  echo "# Written by script/build-prefig-wasm.sh; do not edit."
  echo "commit=$commit"
  echo "version=$version"
  echo "built=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
} > "$out/BUILD"
sed -i.bak "s/^export const PREFIG_WASM_VERSION = .*/export const PREFIG_WASM_VERSION = \"$version\";/" "$protocol"
rm -f "$protocol.bak"

echo "Wrote $out:"
ls -la "$out"

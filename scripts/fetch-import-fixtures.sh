#!/usr/bin/env bash
# Real export files from other authenticators, for scripts/test-importers.ts.
# They're Aegis's own importer test resources (GPL-3.0), so they're fetched
# into .cache/ rather than kept in this repository.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
dest="$root/.cache/import-fixtures"
[ -d "$dest" ] && exit 0
tmp=$(mktemp -d)
git clone -q --depth 1 --filter=blob:none --sparse https://github.com/beemdevelopment/Aegis.git "$tmp/aegis"
git -C "$tmp/aegis" sparse-checkout set app/src/test/resources/com/beemdevelopment/aegis/importers
mkdir -p "$dest"
cp "$tmp"/aegis/app/src/test/resources/com/beemdevelopment/aegis/importers/* "$dest/"
rm -rf "$tmp"
echo "fixtures in $dest"

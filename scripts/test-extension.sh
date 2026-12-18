#!/usr/bin/env bash
# Runs scripts/test-extension.ts in Playwright's image (Chromium + its
# libraries), as your user so nothing in the project ends up root-owned.
# Builds the extension first unless SKIP_BUILD=1.
set -euo pipefail
cd "$(dirname "$0")/.."
[ "${SKIP_BUILD:-}" = 1 ] || node scripts/build-extension.ts
IMAGE=mcr.microsoft.com/playwright:v1.56.1-noble # keep in step with playwright-core
mkdir -p .cache/extension-test
exec timeout 180 docker run --rm --init --ipc=host \
  --user "$(id -u):$(id -g)" -e HOME=/tmp -e DEBUG="${DEBUG:-}" -e SHOT_DIR="$PWD/.cache/extension-test" \
  -v "$PWD:$PWD" -w "$PWD" "$IMAGE" \
  node scripts/test-extension.ts

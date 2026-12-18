#!/usr/bin/env bash
# Runs the BruleeCore (iOS derivation) tests on Linux in the official Swift
# image, as the host user, against core/vectors.json. No Mac needed.
#   scripts/ios-core-test.sh
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
docker run --rm \
  --user "$(id -u):$(id -g)" \
  -e HOME=/cache/home \
  -v brulee_swift-cache:/cache \
  -v "$root":/project \
  -w /project/ios/BruleeKit \
  swift:6.1-noble \
  swift test --scratch-path /cache/build "$@"

#!/usr/bin/env bash
# Runs Gradle for the Android app inside the local/android-builder image, as
# the host user (so nothing in the repo ends up root-owned). Examples:
#   scripts/android.sh assembleDebug
#   scripts/android.sh :brulee-core:test
set -euo pipefail
cd "$(dirname "$0")/.."
for v in brulee_android-sdk brulee_android-gradle; do docker volume inspect "$v" >/dev/null 2>&1 || docker volume create "$v" >/dev/null; done
# First run: the SDK volume is seeded from the image; hand both volumes to the host user.
docker run --rm --user 0 --entrypoint sh \
  -v brulee_android-sdk:/opt/android-sdk -v brulee_android-gradle:/cache/gradle \
  local/android-builder:latest -c "chown -R $(id -u):$(id -g) /opt/android-sdk /cache/gradle 2>/dev/null; true" >/dev/null
exec docker run --rm --user "$(id -u):$(id -g)" --entrypoint bash \
  -e HOME=/cache/gradle/home -e GRADLE_USER_HOME=/cache/gradle \
  -v brulee_android-sdk:/opt/android-sdk -v brulee_android-gradle:/cache/gradle \
  -v "$PWD:/project" -w /project/android \
  local/android-builder:latest -c "mkdir -p /cache/gradle/home; yes | sdkmanager --licenses >/dev/null 2>&1 || true; ./gradlew --no-daemon --console=plain $*"

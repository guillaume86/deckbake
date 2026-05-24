#!/usr/bin/env bash
# Walking-skeleton verification.
#
# Builds the example end-to-end in a Linux container (cast-recorder's
# node-pty doesn't ship Windows prebuilds), captures the resulting cast
# back to the host, and optionally runs the Slidev build.
#
# Usage (from the repo root or from this directory):
#   examples/walking-skeleton/verify.sh         # dry-run + execute, no Slidev
#   examples/walking-skeleton/verify.sh slidev  # also run `slidev build`
#
# Requires: Docker Desktop (Windows/macOS) or a Linux Docker daemon.
set -euo pipefail

# Resolve repo root and example dir regardless of where this is invoked.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
EXAMPLE_DIR="${SCRIPT_DIR}"
PUBLIC_DIR="${EXAMPLE_DIR}/public"
mkdir -p "${PUBLIC_DIR}/deckbake"

# Docker Desktop on Windows needs a Windows-style host path for -v;
# cygpath translates Git Bash's unix-style $PWD when available.
host_path() {
  if command -v cygpath >/dev/null 2>&1; then
    cygpath -w "$1"
  else
    printf '%s' "$1"
  fi
}

IMAGE_TAG="${DECKBAKE_VERIFY_IMAGE:-deckbake-verify}"

echo "==> docker build -t ${IMAGE_TAG}"
docker build \
  -t "${IMAGE_TAG}" \
  -f "${EXAMPLE_DIR}/Dockerfile" \
  "${REPO_ROOT}"

PUBLIC_HOST="$(host_path "${PUBLIC_DIR}")"

echo "==> deckbake build --execute (produces public/deckbake/hello.cast)"
docker run --rm \
  -v "${PUBLIC_HOST}:/repo/examples/walking-skeleton/public" \
  --entrypoint bash \
  "${IMAGE_TAG}" \
  -c 'mkdir -p public/deckbake && pnpm exec deckbake build --execute'

if [ ! -s "${PUBLIC_DIR}/deckbake/hello.cast" ]; then
  echo "FAIL: ${PUBLIC_DIR}/deckbake/hello.cast is missing or empty" >&2
  exit 1
fi
echo "==> OK: $(wc -c < "${PUBLIC_DIR}/deckbake/hello.cast") bytes recorded"

if [ "${1:-}" != "slidev" ]; then
  exit 0
fi

echo "==> slidev build (extracts dist via docker cp)"
CONTAINER_NAME="deckbake-verify-slidev-$$"
docker run --name "${CONTAINER_NAME}" \
  -v "${PUBLIC_HOST}:/repo/examples/walking-skeleton/public" \
  --entrypoint bash \
  "${IMAGE_TAG}" \
  -c 'pnpm exec slidev build --out /tmp/dist'
trap 'docker rm -f "${CONTAINER_NAME}" >/dev/null 2>&1 || true' EXIT
rm -rf "${EXAMPLE_DIR}/dist"
docker cp "${CONTAINER_NAME}:/tmp/dist" "${EXAMPLE_DIR}/dist"
echo "==> OK: ${EXAMPLE_DIR}/dist/index.html"

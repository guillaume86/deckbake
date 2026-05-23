#!/usr/bin/env bash
# Playwright runner — implements the recipe-playwright-bdd contract.
#
# Required env (set by the plugin):
#   DECKBAKE_TAG           the @<tag> to grep features by
#   DECKBAKE_OUT_DIR       container path to write <tag>.webm under
#   DECKBAKE_FEATURES_DIR  container path the runner globs for *.feature
#   DECKBAKE_STEPS_DIR     container path for step impls
#
# Optional env (recipe `env:` block, passed verbatim):
#   LANDING_URL  — example-specific; consumed by landing.steps.ts
set -euo pipefail

: "${DECKBAKE_TAG:?DECKBAKE_TAG is required}"
: "${DECKBAKE_OUT_DIR:?DECKBAKE_OUT_DIR is required}"
: "${DECKBAKE_FEATURES_DIR:?DECKBAKE_FEATURES_DIR is required}"
: "${DECKBAKE_STEPS_DIR:?DECKBAKE_STEPS_DIR is required}"

cd /work

# Clean prior runs so test-results/ doesn't accumulate stale webms.
rm -rf test-results .features-gen

# Generate .features-gen/*.spec.ts from the mounted features.
npx bddgen

tag="@${DECKBAKE_TAG}"
if ! grep -RqE "(^|\s)${tag}(\s|$)" "${DECKBAKE_FEATURES_DIR}"; then
    echo "no scenario tagged ${tag}; nothing to record." >&2
    exit 1
fi

# Run only scenarios tagged with @<tag>.
set +e
npx playwright test --grep "${tag}"
test_exit=$?
set -e

mkdir -p "${DECKBAKE_OUT_DIR}"
video=$(find test-results -name 'video.webm' -print -quit || true)
if [ -z "${video}" ]; then
    echo "playwright produced no video.webm" >&2
    exit "${test_exit:-1}"
fi
if [ "${test_exit}" -ne 0 ]; then
    cp "${video}" "${DECKBAKE_OUT_DIR}/${DECKBAKE_TAG}.failed.webm"
    echo "FAILED: video copied to ${DECKBAKE_OUT_DIR}/${DECKBAKE_TAG}.failed.webm" >&2
    exit "${test_exit}"
fi
cp "${video}" "${DECKBAKE_OUT_DIR}/${DECKBAKE_TAG}.webm"
echo "wrote ${DECKBAKE_OUT_DIR}/${DECKBAKE_TAG}.webm"

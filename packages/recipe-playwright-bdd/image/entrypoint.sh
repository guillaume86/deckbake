#!/usr/bin/env bash
# Bundled entrypoint for the @deckbake/recipe-playwright-bdd runner image.
#
# Invoked per recipe via:
#   docker compose exec playwright /entrypoint.sh <tag>
#
# Argv:
#   $1 = scenario tag to grep features by (e.g. `cost-centers` for `@cost-centers`)
#
# Env (consumer's recipe `env:` block, verbatim) is available but not
# consumed here — step impls read what they care about.
#
# Bind-mount layout (set by the recipe's compose override):
#   /work/features  ← consumer's recipes/ (globbed for *.feature)
#   /work/steps     ← consumer's recipes/steps/ (globbed for *.ts)
#   /out            ← <deck.dir>/.deckbake/playwright-out/ (we write here)

set -euo pipefail

tag="${1:?tag is required as positional argument}"

cd /work
rm -rf test-results .features-gen

# bddgen + playwright config (image-baked) point at /work/features + /work/steps.
npx bddgen

# No scenarios with this tag → exit non-zero so the recipe sees the failure.
if ! grep -RqE "(^|[[:space:]])@${tag}([[:space:]]|$)" /work/features; then
    echo "no scenario tagged @${tag} in /work/features; nothing to record." >&2
    exit 1
fi

set +e
npx playwright test --grep "@${tag}"
test_exit=$?
set -e

mkdir -p /out

# Chromium's MediaRecorder (what Playwright's `video: 'on'` uses) writes
# WebM without finalising the container Duration element. Browsers then
# report a ~1s duration and a `seekable` range of [0, ~1s], so they refuse
# to seek into the recording — which silently breaks <BrowserCast> chapter
# navigation (every chapter resolves to frame 0). Remuxing through ffmpeg
# (`-c copy`, no re-encode) rewrites a correct header and makes the file
# seekable. ffmpeg ships in the Playwright base image (/usr/bin/ffmpeg);
# fall back to a raw copy if it's ever missing or errors, so a recording is
# never lost — only its seekability.
remux_or_copy() {
    src="$1"
    dst="$2"
    if command -v ffmpeg >/dev/null 2>&1 &&
        ffmpeg -y -loglevel error -i "${src}" -c copy "${dst}"; then
        return 0
    fi
    echo "warning: ffmpeg remux failed; copying raw webm (chapters won't seek)" >&2
    cp "${src}" "${dst}"
}

# Find the video produced by Playwright's `video: 'on'`. On failure we
# keep it under a `.failed.webm` stem so a re-run with the same tag
# doesn't clobber the last-passing artifact.
video=$(find test-results -name 'video.webm' -print -quit || true)
if [ -z "${video}" ]; then
    echo "playwright produced no video.webm" >&2
    exit "${test_exit:-1}"
fi
if [ "${test_exit}" -ne 0 ]; then
    cp "${video}" "/out/${tag}.failed.webm"
    # Persist Playwright's failure context next to the .failed.webm and
    # echo it to stderr so the recipe's captured-and-surfaced error block
    # shows the step/file/locator that actually broke instead of just
    # "FAILED: video copied to ...".
    err_ctx=$(find test-results -name 'error-context.md' -print -quit || true)
    if [ -n "${err_ctx}" ]; then
        cp "${err_ctx}" "/out/${tag}.error.md"
        echo "" >&2
        echo "--- error-context.md (full at /out/${tag}.error.md): ---" >&2
        cat "${err_ctx}" >&2
        echo "--- end error-context.md ---" >&2
        echo "" >&2
    fi
    echo "FAILED: video copied to /out/${tag}.failed.webm" >&2
    exit "${test_exit}"
fi
remux_or_copy "${video}" "/out/${tag}.webm"
echo "wrote /out/${tag}.webm"

# Best-effort sidecars next to the webm. The Vue player consumes them
# but renders fine without.
timeline=$(find test-results -name 'timeline.json' -print -quit || true)
if [ -n "${timeline}" ]; then
    cp "${timeline}" "/out/${tag}.timeline.json"
    echo "wrote /out/${tag}.timeline.json"
fi
vtt=$(find test-results -name 'chapters.vtt' -print -quit || true)
if [ -n "${vtt}" ]; then
    cp "${vtt}" "/out/${tag}.chapters.vtt"
    echo "wrote /out/${tag}.chapters.vtt"
fi

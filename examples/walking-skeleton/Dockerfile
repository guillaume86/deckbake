# Verification image for the walking-skeleton example.
#
# Mirrors the mpleo-demos recorder image (the reference consumer's
# working setup), since asciinema-automation 0.2.x speaks asciinema v2's
# CLI (--cols/--rows, banner format) — asciinema v3 (Rust) is NOT
# compatible without significant changes. Phase 5 of PHASES.md will
# replace this Python toolchain with a Node port; until then, mirror.
#
# Usage from the repo root:
#   docker build -t deckbake-verify -f examples/walking-skeleton/Dockerfile .
#   docker run --rm \
#     -v "$(pwd)/examples/walking-skeleton/slides/public:/repo/examples/walking-skeleton/slides/public" \
#     deckbake-verify

FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
       bash ca-certificates curl \
       asciinema python3 python3-pip \
  && rm -rf /var/lib/apt/lists/*

# asciinema-automation: pin to the same version mpleo-demos uses
# (mismatches against asciinema v2's startup banner break the wrapper).
RUN pip3 install --break-system-packages --no-cache-dir asciinema-automation==0.2.2 \
  && asciinema-automation --help >/dev/null

# Stable interactive bash environment for recording.
# - SHELL=/bin/bash so `asciinema rec` doesn't fall back to dash.
# - PS1='\n>>> ' so the wrapper's default expect pattern matches AND its
#   initial `process.expect("\n")` consumes the leading newline.
# - PAGER/GIT_PAGER/LESS neutralise pager-on-TTY hangs (git, less, etc).
# - TERM/COLORTERM let ANSI sequences flow into the cast.
ENV SHELL=/bin/bash \
    TERM=xterm-256color \
    COLORTERM=truecolor \
    PAGER=cat \
    GIT_PAGER=cat \
    LESS=FRX
RUN printf '%s\n' \
      "export PS1='\\n>>> '" \
      "export PS2='>>> '" \
      "export HISTFILE=/dev/null" \
      "unset PROMPT_COMMAND" \
    >> /etc/bash.bashrc

# pnpm via corepack — pinned by the repo's packageManager field.
RUN corepack enable && corepack prepare pnpm@11.1.3 --activate

WORKDIR /repo
COPY . /repo/

# Fresh install inside the container (host node_modules may have
# Windows symlinks / wrong arch).
RUN rm -rf node_modules packages/*/node_modules examples/*/node_modules \
  && pnpm install --frozen-lockfile

WORKDIR /repo/examples/walking-skeleton

CMD ["pnpm", "exec", "deckbake", "build", "--execute"]

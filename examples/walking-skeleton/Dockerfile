# Verification image for the walking-skeleton example.
#
# Phase 7: this image no longer needs the asciinema CLI, the
# asciinema-automation pip package, or the PS1='\n>>> ' bash bashrc hack
# its expect loop required. `@deckbake/recipe-asciinema` now drives the
# recording in-process via @deckbake/cast-recorder (node-pty + an
# asciicast v2 writer in TS).
#
# node-pty (the only native dep added by Phase 7) does not ship a Linux
# prebuild in 1.x, so build-essential + python3 are required at *build*
# time to compile its bindings via node-gyp. They are not needed at
# runtime; a multi-stage build could drop them from the final image, but
# this is a verify image so keep it single-stage.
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
       build-essential python3 \
  && rm -rf /var/lib/apt/lists/*

# pnpm via corepack — pinned by the repo's packageManager field.
RUN corepack enable && corepack prepare pnpm@11.1.3 --activate

WORKDIR /repo
COPY . /repo/

# Fresh install inside the container (host node_modules may have
# Windows symlinks / wrong arch). This is where node-pty compiles.
RUN rm -rf node_modules packages/*/node_modules examples/*/node_modules \
  && pnpm install --frozen-lockfile

WORKDIR /repo/examples/walking-skeleton

CMD ["pnpm", "exec", "deckbake", "build", "--execute"]

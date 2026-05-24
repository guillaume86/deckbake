# Verification image for the walking-skeleton example.
#
# Phase 7: this image no longer needs Python or the asciinema CLI.
# `@deckbake/recipe-asciinema` now drives the recording in-process via
# @deckbake/cast-recorder (node-pty + an asciicast v2 writer in TS), so
# the container only has to provide a usable interactive bash and the
# Node toolchain to run `deckbake build`.
#
# Usage from the repo root:
#   docker build -t deckbake-verify -f examples/walking-skeleton/Dockerfile .
#   docker run --rm \
#     -v "$(pwd)/examples/walking-skeleton/slides/public:/repo/examples/walking-skeleton/slides/public" \
#     deckbake-verify

FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

# pnpm via corepack — pinned by the repo's packageManager field.
RUN corepack enable && corepack prepare pnpm@11.1.3 --activate

WORKDIR /repo
COPY . /repo/

# Fresh install inside the container (host node_modules may have
# Windows symlinks / wrong arch). node-pty has prebuilds for linux x64.
RUN rm -rf node_modules packages/*/node_modules examples/*/node_modules \
  && pnpm install --frozen-lockfile

WORKDIR /repo/examples/walking-skeleton

CMD ["pnpm", "exec", "deckbake", "build", "--execute"]

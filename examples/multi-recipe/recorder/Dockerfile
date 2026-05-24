# Recorder image. Phase 7: the asciinema CLI, asciinema-automation pip
# package, and PS1='\n>>> ' / pager-neutralising env are gone —
# @deckbake/recipe-asciinema now drives the recording from the host via
# node-pty, so this container only needs an interactive bash.

FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /repo/examples/multi-recipe

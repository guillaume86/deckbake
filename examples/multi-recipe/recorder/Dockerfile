# Recorder image. Phase 7: the asciinema toolchain (apt asciinema +
# pip asciinema-automation + the PS1='\n>>> ' / pager-neutralising env)
# is gone — @deckbake/recipe-asciinema now drives the recording in-process
# from the host via node-pty, so this container only needs a usable bash
# (and whatever the consumer wants to run inside it).

FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /repo/examples/multi-recipe

# Recorder image — lifted from examples/walking-skeleton/Dockerfile.
# Phase 5 of PHASES.md replaces this Python-based toolchain with a Node
# port; until then, mirror mpleo-demos's working stack.

FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
       bash ca-certificates curl \
       asciinema python3 python3-pip \
  && rm -rf /var/lib/apt/lists/*

RUN pip3 install --break-system-packages --no-cache-dir asciinema-automation==0.2.2 \
  && asciinema-automation --help >/dev/null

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

WORKDIR /repo/examples/multi-recipe

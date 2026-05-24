# Bundled base image for @deckbake/recipe-playwright-bdd.
#
# Staged into `<deck.dir>/.deckbake/playwright-runner/` at the recipe's
# configResolved hook, then built by `docker compose up --build` at the
# driver's buildStart. The recipe writes a sibling compose override that
# points its `build.context` at the staged directory.
#
# `package.json` here is the CONSUMER's `recipes/steps/package.json`,
# copied in at stage time. It must declare:
#   - @playwright/test
#   - playwright-bdd
#   - @cucumber/cucumber
# Plus any project-specific step-impl extras (mouse-helper, custom
# assertion libs, etc.). The image runs `npm install` against this
# package.json, so the resulting `/work/node_modules` matches whatever
# the consumer's `recipes/steps/*.ts` `import`s.
#
# The consumer's host node_modules NEVER bind-mounts into the container
# — that would break on Windows (Linux container, Windows-native
# binaries). Container-side `npm install` produces Linux-native
# node_modules at build time.

FROM mcr.microsoft.com/playwright:v1.60.0-jammy

WORKDIR /work

# Stage 1: install runtime deps from the consumer's recipes/steps/package.json.
COPY package.json /work/package.json
RUN npm install --no-audit --no-fund

# Stage 2: bake in our playwright config + entrypoint.
COPY playwright.config.ts /work/playwright.config.ts
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# Compose overrides CMD with `sleep infinity` so the service stays alive
# across `docker compose exec` calls — one container, many recipes.
CMD ["sleep", "infinity"]

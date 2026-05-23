# Playwright runner image — implements the runner contract documented in
# packages/recipe-playwright-bdd/src/index.ts. The plugin dispatches via
# `compose:playwright exec` and supplies all config via env:
#   DECKBAKE_TAG, DECKBAKE_OUT_DIR, DECKBAKE_FEATURES_DIR, DECKBAKE_STEPS_DIR
#
# This image bakes the BDD toolchain (playwright-bdd + cucumber + bddgen)
# into /work and stays alive under compose so the plugin can `docker compose
# exec` per recipe.

FROM mcr.microsoft.com/playwright:v1.49.0-jammy

WORKDIR /work

# Pinned to playwright-bdd's stated peer range (^1.49) so the Playwright
# base image and the BDD layer agree on browser binaries.
COPY package.json /work/package.json
RUN npm install --no-audit --no-fund

COPY playwright.config.ts /work/playwright.config.ts
COPY entrypoint.sh /work/entrypoint.sh
RUN chmod +x /work/entrypoint.sh

# Compose overrides CMD with `sleep infinity` so the service stays up;
# the plugin invokes `entrypoint.sh` via docker compose exec.
CMD ["sleep", "infinity"]

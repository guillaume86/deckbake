---
theme: default
title: Multi-recipe demo
addons:
  - '@deckbake/recipe-asciinema'
  - '@deckbake/recipe-playwright-bdd'
  - '@deckbake/recipe-sqlcmd'
---

# deckbake — three recipes

One deck. Three artefacts. One `deckbake build`.

---
title: hello
recipe:
  asciinema:
    tape: hello.sh
---

# Terminal recording

<AsciinemaCast src="/deckbake/hello.cast" />

---
title: db state
recipe:
  sqlcmd:
    inline: |
      SELECT name FROM sys.databases ORDER BY name
      -- expect: master
    artifact: db-state.json
---

# SQL snapshot

<SqlResult src="/deckbake/db-state.json" />

---
title: landing page
recipe:
  playwright-bdd:
    feature: landing-page.feature
---

# Browser walkthrough

<BrowserCast
  src="/deckbake/cost-centers.webm"
  chapters="/deckbake/cost-centers.chapters.vtt"
  pills
/>

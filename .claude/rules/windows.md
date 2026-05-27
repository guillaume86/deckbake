# Asciinema on Windows

`@deckbake/recipe-asciinema` shells out to `asciinema-automation`, which
uses `pexpect` (Unix-only — needs real PTYs via `fcntl`/`termios`). The
asciinema CLI itself does not support native Windows either (upstream
README: "Windows is currently not supported"). Git Bash is **not**
sufficient — it's a Cygwin/MSYS layer, not a real PTY.

For Windows contributors:
- `deckbake build --dry-run` (the authoring loop) works natively;
  no asciinema needed.
- The default `deckbake build` (recipes actually run) requires
  **Docker** (a Linux container) or **WSL2**. Docker is the canonical
  answer because it matches the Phase 2 `driver-compose` deployment
  target. WSL2 works as a faster iteration loop if you're doing
  recipe-plugin development.
- `@deckbake/driver-local` itself is portable: it spawns binaries via
  `child_process.spawn` with `shell: false` and doesn't touch bash.

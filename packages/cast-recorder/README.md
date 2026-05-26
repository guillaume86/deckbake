# @deckbake/cast-recorder

A Node port of [asciinema-automation](https://github.com/PierreMarchand20/asciinema_automation):
parse a tape file, drive a PTY-attached shell through its instructions,
and write the result as an [asciicast v2](https://docs.asciinema.org/manual/asciicast/v2/)
file.

This package is the headless recording engine consumed by
[`@deckbake/recipe-asciinema`](../recipe-asciinema/). Use it directly only
if you want to drive a tape from your own code — most users want the
recipe plugin.

## Tape DSL

The tape DSL is verbatim-compatible with asciinema-automation 0.2.x, so
existing `.sh` tape files work unchanged.

| Directive (prefix: `#$ `)         | Meaning |
|-----------------------------------|---------|
| `wait <ms>`                       | inter-instruction delay |
| `delay <ms>`                      | per-keystroke delay |
| `expect <regex>`                  | wait for PTY output matching regex |
| `send <text>`                     | type text char-by-char (no newline) |
| `sendcharacter <text>`            | send text raw, no delay |
| `sendcontrol <char>`              | send Ctrl-`<char>` |
| `sendarrow up\|down\|left\|right [N]` | send arrow N times (default 1) |
| `sendlinearrow ... [N]`           | same + Enter after |
| `marker [label]`                  | write an asciicast v2 `m` event at the current time |

Plain non-directive, non-comment lines are typed char-by-char and end
with Enter. Backslash continuation joins with the next line.

## Surface

```ts
import {
  parseTape,
  runTape,
  AsciicastWriter,
  spawnPty,
} from '@deckbake/cast-recorder'

const result = await runTape({
  tapePath: 'tapes/hello.sh',
  castPath: 'out/hello.cast',
  shellCmd: ['bash'],
  cols: 100,
  rows: 30,
})
```

See [`src/runner.ts`](src/runner.ts) for the full options surface, including
`expectTimeoutMs`, `gracefulExitMs`, and the `onInstruction` callback used
to surface progress to the deckbake CLI.

## Why a port and not a wrapper?

The Python reference runs as an external process, which means deckbake
would need a Python interpreter in every consumer image. A Node port
keeps the dependency tree pure-Node and lets us add hooks (`onInstruction`,
typed exit codes) without forking upstream.

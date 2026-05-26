import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { runTape } from '@deckbake/cast-recorder';
import type {
  ArtifactDefaults,
  DeckbakePlugin,
  WrittenText,
} from '@deckbake/core';

export interface AsciinemaOptions {
  // Service handle to dispatch the recording against. Defaults to
  // 'local:host'; when the implicit local driver is in effect, no via:
  // needs to be configured.
  readonly via?: string;
  readonly tapesDir?: string;
  // PTY size for the recording. Defaults match the old asciinema v2 flags
  // (`--cols 100 --rows 30`) the Phase 1 plugin shelled out to.
  readonly cols?: number;
  readonly rows?: number;
  // Shell to spawn inside the (optional) interactive-shell prefix.
  // Defaults to bash.
  readonly shell?: string;
  // Per-`#$ expect` timeout (ms). Mirrors asciinema-automation's --timeout.
  readonly expectTimeoutMs?: number;
  // How long to wait for the tape shell to exit after EOT is sent before
  // killing it. Defaults to 3000ms — well-behaved bash exits in <100ms.
  // Override if the consumer's image runs slow shutdown traps.
  readonly gracefulExitMs?: number;
}

const ARTIFACT_DEFAULTS: ArtifactDefaults = {
  subdir: 'deckbake',
  ext: 'cast',
};

// Inline tape content gets written to a synthetic tape file under
// .deckbake/synth-tapes/ before the recorder runs. Mirrors how
// recipe-playwright-bdd handles its inline `gherkin:` content.
const SYNTH_DIR = '.deckbake/synth-tapes';

export function asciinema(opts: AsciinemaOptions = {}): DeckbakePlugin {
  const tapesDir = opts.tapesDir ?? 'recipes';
  const via = opts.via ?? 'local:host';
  return {
    name: 'recipe-asciinema',
    kind: 'asciinema',
    capabilities: { requires: ['exec', 'interactive-shell'] },
    validate(recipe, ctx) {
      const tape = recipe.options['tape'];
      const inline = recipe.options['inline'];
      const hasTape = typeof tape === 'string' && tape.length > 0;
      const hasInline = typeof inline === 'string' && inline.length > 0;
      if (hasTape === hasInline) {
        return ['recipe.asciinema: exactly one of {tape, inline} required'];
      }
      if (hasTape) {
        const tapePath = resolveTape(ctx.deck.dir, tapesDir, tape as string);
        if (!existsSync(tapePath)) {
          return [`recipe.asciinema.tape: file not found (${tapePath})`];
        }
      }
      return [];
    },
    async record(ctx, recipe) {
      const castPath = ctx.resolveArtifact(recipe, ARTIFACT_DEFAULTS);
      await ctx.mkdirArtifactParent(castPath);

      const inline = recipe.options['inline'] as string | undefined;
      let tapePath: string;
      let synthCleanup: (() => Promise<void>) | undefined;
      if (typeof inline === 'string' && inline.length > 0) {
        const synth = await writeSynthTape(ctx.deck.dir, recipe, inline);
        tapePath = synth.path;
        synthCleanup = synth.cleanup;
      } else {
        const tape = recipe.options['tape'] as string;
        tapePath = resolveTape(ctx.deck.dir, tapesDir, tape);
      }

      const service = ctx.services.require(via);
      const shell = opts.shell ?? 'bash';

      // Bash gets a generated rcfile + protocol env so the consumer's
      // image doesn't have to bake PS1/PROMPT_COMMAND/pager-neutralisation
      // into its Dockerfile. Other shells (zsh, dash) fall through with
      // env-only — they're rare for tapes and we don't yet have a per-shell
      // contract.
      let rcfileHandle: WrittenText | undefined;
      let shellArgs: readonly string[] = [shell];
      const env: Record<string, string> = { ...PROTOCOL_PTY_ENV };

      if (shell === 'bash' && service.writeText) {
        rcfileHandle = await service.writeText(BASH_RCFILE, {
          suffix: '.bashrc',
        });
        shellArgs = [shell, '--rcfile', rcfileHandle.path];
      }

      if (!service.interactiveShell) {
        throw new Error(
          `recipe.asciinema: service '${via}' does not implement interactiveShell() — required to drive a tape`,
        );
      }
      const spec = service.interactiveShell({ env, args: shellArgs });
      const shellCmd = spec.cmd;

      const task = ctx.task;
      try {
        const result = await runTape({
          tapePath,
          castPath,
          shellCmd,
          ...(spec.env !== undefined ? { env: spec.env } : {}),
          cols: opts.cols ?? 100,
          rows: opts.rows ?? 30,
          expectTimeoutMs: opts.expectTimeoutMs ?? 600_000,
          gracefulExitMs: opts.gracefulExitMs ?? 3_000,
          onInstruction(instr) {
            // Surface typed lines + their expect markers on the task's
            // sub-row. Skip wait/delay/sendControl/sendArrow — they're
            // either too chatty or render badly as text.
            if (!task) return;
            if (instr.kind === 'send' || instr.kind === 'sendLine') {
              task.detail(`› ${trim80(instr.text)}`);
            } else if (instr.kind === 'expect') {
              task.detail(`· expect /${trim80(instr.pattern)}/`);
            }
          },
        });

        // Honour the tape shell's exit code. Bash's implicit exit (on EOT)
        // returns the last command's `$?`, so a final command that failed
        // (or any `<cmd> || exit $?` opt-in mid-tape) bubbles up here.
        // Without this, the recipe would silently report ✓ while the cast
        // captured a failure and downstream recipes would see broken state.
        if (result.exitCode !== 0) {
          throw new Error(
            `recipe.asciinema: tape shell exited ${result.exitCode} — a command in the tape failed (use \`<cmd> || exit $?\` in the tape to bail at a specific step)`,
          );
        }

        if (result.markerCount > 0) {
          // Each `#$ marker` becomes a pause point for <AsciinemaCast
          // chapters>. The slide's frontmatter `clicks:` must match the
          // marker count for the click-advance flow to line up; warn loud
          // when it doesn't so the deck author hears about drift at build
          // time, not at presentation time.
          const declared = ctx.slide?.frontmatter['clicks'];
          if (typeof declared !== 'number') {
            ctx.logger.warn(
              `recipe.asciinema: ${result.markerCount} marker(s) recorded but \`clicks:\` is not set on the slide — add \`clicks: ${result.markerCount}\` to enable <AsciinemaCast chapters>`,
            );
          } else if (declared !== result.markerCount) {
            ctx.logger.warn(
              `recipe.asciinema: ${result.markerCount} marker(s) recorded but slide declares \`clicks: ${declared}\` — values should match for <AsciinemaCast chapters>`,
            );
          }
        }

        return {
          artifact: result.castPath,
          bytes: result.bytes,
          durationMs: result.durationMs,
          extra: { markerCount: result.markerCount },
        };
      } finally {
        if (rcfileHandle) await rcfileHandle.cleanup();
        if (synthCleanup) await synthCleanup();
      }
    },
  };
}

// Bash init the cast-recorder needs every tape to run under. Sourced
// before any tape command, isolated from the user's history, with a
// deterministic prompt. Sourcing /etc/bash.bashrc + ~/.bashrc first
// preserves any consumer-image PATH/alias setup; our exports run last
// so they win.
const BASH_RCFILE = `# deckbake cast-recorder: generated; do not edit.
[ -f /etc/bash.bashrc ] && . /etc/bash.bashrc
[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"
export PS1='\\n>>> '
export PS2='>>> '
export HISTFILE=/dev/null
unset PROMPT_COMMAND
`;

// PTY-time / subshell env. TERM + COLORTERM are read at PTY allocation
// before the shell starts, so they can't live in the rcfile. The pager
// trio (PAGER/GIT_PAGER/LESS) must leak into subprocesses (git, less,
// man) so we set them on the exec env rather than relying on the rcfile.
const PROTOCOL_PTY_ENV: Readonly<Record<string, string>> = {
  TERM: 'xterm-256color',
  COLORTERM: 'truecolor',
  PAGER: 'cat',
  GIT_PAGER: 'cat',
  LESS: 'FRX',
};

export default asciinema;

function trim80(s: string): string {
  // Tape-instruction text can carry trailing \n / control chars that
  // garble the spinner row. Strip + truncate so the sub-row stays one
  // visual line.
  const oneLine = s.replace(/\s+/g, ' ').trim();
  return oneLine.length > 80 ? `${oneLine.slice(0, 77)}...` : oneLine;
}

function resolveTape(deckDir: string, tapesDir: string, tape: string): string {
  if (isAbsolute(tape)) return tape;
  const base = isAbsolute(tapesDir) ? tapesDir : join(deckDir, tapesDir);
  return join(base, tape);
}

interface SynthTape {
  readonly path: string;
  cleanup(): Promise<void>;
}

async function writeSynthTape(
  deckDir: string,
  recipe: { artifact?: string; options: Readonly<Record<string, unknown>> },
  content: string,
): Promise<SynthTape> {
  const dir = join(deckDir, SYNTH_DIR);
  await mkdir(dir, { recursive: true });
  const stem =
    recipe.artifact?.replace(/\.cast$/i, '') ??
    createHash('sha256').update(content).digest('hex').slice(0, 12);
  const path = join(dir, `${stem}.sh`);
  await writeFile(path, content, 'utf8');
  return {
    path,
    async cleanup() {
      await rm(path, { force: true });
    },
  };
}

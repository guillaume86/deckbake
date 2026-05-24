import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type DeckbakePlugin, ExecError, type ExecFn } from '@deckbake/core';
import { defaultProjectName } from './project.js';
import { runSpawn } from './spawn.js';

// A bind-mount translation entry. The driver does NOT add or read the
// mount in compose.yaml — it only uses this table to rewrite absolute
// host paths in exec args to their container equivalent. Keep this in
// sync with the compose.yaml `volumes:` declarations.
export interface ComposeMount {
  readonly host: string;
  readonly container: string;
}

export interface ComposeOptions {
  readonly file: string;
  readonly services: readonly string[];
  readonly project?: string;
  readonly build?: boolean;
  readonly mounts?: readonly ComposeMount[];
}

interface ResolvedMount {
  readonly hostNormalized: string;
  readonly container: string;
}

interface ComposeRuntimeState {
  readonly project: string;
  readonly composeFile: string;
  readonly baseArgs: readonly string[];
  readonly mounts: readonly ResolvedMount[];
}

const STATE_KEY = 'driver-compose:state';

export function compose(opts: ComposeOptions): DeckbakePlugin {
  return {
    name: 'driver-compose',
    capabilities: {
      provides: ['exec', 'interactive-shell', 'compose-overrides'],
    },
    async buildStart(ctx) {
      // Dry-run short-circuit: nothing to spin up if record() won't run.
      // Keeps `deckbake build` (no --execute) Docker-free for fast author
      // iteration.
      if (!ctx.runOptions.execute) {
        ctx.logger.step("compose: dry-run, skipping 'up'");
        return;
      }
      const project = opts.project ?? defaultProjectName(ctx.deck.dir);
      const composeFile = resolve(ctx.deck.dir, opts.file);
      const overrides = discoverOverrides(ctx.deck.dir);
      const baseArgs = [
        'compose',
        '-p',
        project,
        '-f',
        composeFile,
        ...overrides.flatMap((p) => ['-f', p]),
      ];
      ctx.logger.section('Spinning up compose stack');
      if (overrides.length > 0) {
        ctx.logger.info(
          `  discovered ${overrides.length} override(s) under .deckbake/`,
        );
      }

      const upArgs = [...baseArgs, 'up', '-d', '--wait'];
      if (opts.build) upArgs.push('--build');
      upArgs.push(...opts.services);
      const upTask = ctx.logger.startTask({
        label: `docker ${upArgs.slice(0, 4).join(' ')} ... up`,
      });
      // Stream `docker compose up --wait`'s own progress lines into the
      // task's sub-row. Compose prints "Container <name> Waiting",
      // "Container <name> Healthy", "Container <name> Exited" etc. as
      // services come up — surface those events so the user has
      // something to watch during the (often slow) healthcheck wait.
      const upResult = await runSpawn(['docker', ...upArgs], {
        onStderr(line) {
          const m = /Container\s+(\S+)\s+(\S+)$/.exec(line.trim());
          if (m) upTask.detail(`› ${m[1]} ${m[2]}`);
        },
      });
      if (upResult.exitCode !== 0) {
        upTask.fail(undefined, new ExecError(['docker', ...upArgs], upResult));
        throw new ExecError(['docker', ...upArgs], upResult);
      }
      upTask.succeed(`compose up ${project}`);

      const mounts = resolveMounts(ctx.deck.dir, opts.mounts);
      const state: ComposeRuntimeState = {
        project,
        composeFile,
        baseArgs,
        mounts,
      };
      ctx.state.set(STATE_KEY, state);

      for (const svc of opts.services) {
        ctx.services.set(`compose:${svc}`, {
          driver: 'compose',
          name: svc,
          exec: composeExec({ service: svc, baseArgs, mounts }),
          // `-it` (TTY + STDIN) is the right form for interactive callers
          // like recipe-asciinema's pty driver; the non-interactive `exec`
          // above uses `-T` instead.
          interactiveShellPrefix: ['docker', ...baseArgs, 'exec', '-it', svc],
        });
      }
    },
    async buildEnd(ctx) {
      if (!ctx.runOptions.execute) return;
      const state = ctx.state.get(STATE_KEY) as ComposeRuntimeState | undefined;
      if (!state) return;
      if (ctx.runOptions.keepUp) {
        ctx.logger.step(`compose: keeping '${state.project}' up (--keep-up)`);
        return;
      }
      const downArgs = [...state.baseArgs, 'down', '-v'];
      const downTask = ctx.logger.startTask({
        label: `compose down ${state.project}`,
      });
      const r = await runSpawn(['docker', ...downArgs]);
      if (r.exitCode !== 0) {
        downTask.fail(
          undefined,
          new Error(`exit ${r.exitCode}: ${r.stderr.trim().slice(0, 500)}`),
        );
      } else {
        downTask.succeed();
      }
    },
  };
}

export default compose;

export { defaultProjectName } from './project.js';

function composeExec(args: {
  service: string;
  baseArgs: readonly string[];
  mounts: readonly ResolvedMount[];
}): ExecFn {
  return async (cmd, opts) => {
    const translatedCmd = cmd.map((a) => rewriteArg(a, args.mounts));
    const execArgs: string[] = [...args.baseArgs, 'exec', '-T'];
    if (opts?.cwd) execArgs.push('--workdir', opts.cwd);
    if (opts?.env) {
      for (const [k, v] of Object.entries(opts.env)) {
        execArgs.push('-e', `${k}=${v}`);
      }
    }
    execArgs.push(args.service, ...translatedCmd);
    const result = await runSpawn(['docker', ...execArgs], {
      ...(opts?.stdin !== undefined ? { stdin: opts.stdin } : {}),
      ...(opts?.onStdout ? { onStdout: opts.onStdout } : {}),
    });
    if (result.exitCode !== 0 && !opts?.allowNonZero) {
      // Surface the user's original cmd in the error, not the docker exec
      // wrapping — the wrapping is a driver-internal detail.
      throw new ExecError(cmd, result);
    }
    return result;
  };
}

function resolveMounts(
  deckDir: string,
  mounts: readonly ComposeMount[] | undefined,
): readonly ResolvedMount[] {
  if (!mounts) return [];
  return mounts.map((m) => ({
    hostNormalized: normalizePath(resolve(deckDir, m.host)),
    container: m.container.replace(/\/+$/, ''),
  }));
}

function normalizePath(p: string): string {
  const forward = p.replaceAll('\\', '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? forward.toLowerCase() : forward;
}

// Compose-overrides capability: any recipe plugin can drop a
// `<name>.compose.yaml` file under `<deck.dir>/.deckbake/` and we pick
// it up automatically as an additional `-f` to `docker compose`. Order
// is alphabetical for determinism; consumer's main compose.yaml is
// always first so override semantics flow consumer → recipes.
function discoverOverrides(deckDir: string): readonly string[] {
  const dotDeckbake = join(deckDir, '.deckbake');
  if (!existsSync(dotDeckbake)) return [];
  return readdirSync(dotDeckbake)
    .filter((f) => f.endsWith('.compose.yaml'))
    .sort()
    .map((f) => join(dotDeckbake, f));
}

function rewriteArg(arg: string, mounts: readonly ResolvedMount[]): string {
  if (mounts.length === 0) return arg;
  const norm = normalizePath(arg);
  for (const m of mounts) {
    if (norm === m.hostNormalized) return m.container;
    const prefix = `${m.hostNormalized}/`;
    if (norm.startsWith(prefix)) {
      return `${m.container}/${norm.slice(prefix.length)}`;
    }
  }
  return arg;
}

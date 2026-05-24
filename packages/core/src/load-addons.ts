import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DeckbakePlugin, Logger } from './types.js';

// Resolves slides.md `addons:` to runtime plugins. For each entry:
//   1. Resolve from the deck's package.json (so workspace-installed
//      packages are found).
//   2. Read the package's `deckbake:` metadata.
//   3. Skip drivers (kind: null) — they need explicit config.
//   4. Skip non-autoWire recipes — they need explicit config too.
//   5. Skip recipes whose kind is already claimed by an explicit
//      plugin in config.plugins (explicit wins).
//   6. Otherwise: dynamic-import, call the factory with no options,
//      register.
//
// Packages that don't declare a `deckbake:` field are silently ignored —
// they may be Slidev-only addons (no deckbake side).
export interface LoadAddonsOptions {
  readonly deckDir: string;
  readonly addons: readonly string[];
  readonly explicitKinds: ReadonlySet<string>;
  readonly logger?: Logger;
}

export async function loadAddonPlugins(
  opts: LoadAddonsOptions,
): Promise<DeckbakePlugin[]> {
  const resolver = createRequire(join(opts.deckDir, 'package.json'));
  const plugins: DeckbakePlugin[] = [];

  for (const addon of opts.addons) {
    let pkgJsonPath: string;
    try {
      pkgJsonPath = resolver.resolve(`${addon}/package.json`);
    } catch {
      throw new Error(
        `addon '${addon}' is in slides.md addons: but cannot be resolved from ${opts.deckDir}. Run 'pnpm install' (or your PM equivalent) to install it.`,
      );
    }

    const pkgJson = JSON.parse(await readFile(pkgJsonPath, 'utf8')) as {
      deckbake?: {
        kind?: string | null;
        factory?: string;
        autoWire?: boolean;
      };
    };
    const meta = pkgJson.deckbake;
    if (!meta) continue; // Slidev-only addon, no deckbake side.
    if (meta.kind == null) continue; // Driver — explicit config required.
    if (!meta.autoWire) continue; // Recipe needs explicit options.
    if (opts.explicitKinds.has(meta.kind)) {
      opts.logger?.step(
        `addon ${addon}: skipping auto-wire (kind '${meta.kind}' has explicit registration)`,
      );
      continue;
    }

    const entryPath = resolver.resolve(addon);
    const mod = (await import(pathToFileURL(entryPath).href)) as Record<
      string,
      unknown
    >;
    const exportName = meta.factory ?? 'default';
    const factory = mod[exportName];
    if (typeof factory !== 'function') {
      throw new Error(
        `addon ${addon}: export '${exportName}' is not a function (got ${typeof factory})`,
      );
    }
    const plugin = (factory as () => DeckbakePlugin)();
    plugins.push(plugin);
  }

  return plugins;
}

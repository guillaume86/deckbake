// `deckbake add <name>` — install a deckbake plugin and wire it into the
// consumer's project.
//
// Flow (see UX.md "deckbake add / deckbake remove"):
//   1. Resolve short name to full package name.
//   2. Install via detected pm.
//   3. Read the package's `deckbake:` metadata.
//   4. If recipe (kind != null): append to slides.md addons:.
//      If driver (kind == null): skip slides.md edit.
//   5. Validate requires.capabilities. If unmet and a known first-party
//      driver provides the missing capability, recursively run add for it.
//   6. If autoWire: false: ensure deckbake.config.ts exists; append
//      configHint as a commented-out plugin entry.
//   7. Unless --no-example: append a minimal example slide for recipes.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createLogger } from '@deckbake/core';
import { addAddon } from '../headmatter.js';
import { commandsFor, detectPm } from '../pm.js';
import { scaffoldPlaywrightBdd } from './scaffold-playwright-bdd.js';

export interface AddOptions {
  readonly projectDir: string;
  readonly deckPath: string;
  readonly name: string;
  readonly withExample: boolean;
  readonly silent?: boolean;
}

export interface AddResult {
  readonly packageName: string;
  readonly kind: string | null;
  readonly autoAddedDrivers: readonly string[];
}

interface PluginMetadata {
  readonly kind?: string | null;
  readonly factory?: string;
  readonly autoWire?: boolean;
  readonly provides?: readonly string[];
  readonly requires?: {
    readonly capabilities?: readonly string[];
  };
  readonly configHint?: string;
}

const FIRST_PARTY_DRIVER_FOR_CAPABILITY: Record<string, string> = {
  exec: '@deckbake/driver-local',
  'interactive-shell': '@deckbake/driver-local',
  // Phase 10: recipe-playwright-bdd requires compose-shaped overrides;
  // only driver-compose provides them today. Triggers a recursive add.
  'compose-overrides': '@deckbake/driver-compose',
};

// Packages with bespoke post-install scaffolding beyond what the generic
// add() flow does. Each handler owns its own slides.md / package.json /
// disk edits and overrides the default example-slide path.
const SPECIAL_SCAFFOLDS: Record<string, true> = {
  '@deckbake/recipe-playwright-bdd': true,
};

const SHORT_PREFIXES = ['@deckbake/recipe-', '@deckbake/driver-'] as const;

function resolveShortName(name: string): string[] {
  // Already a scoped package name → trust the user.
  if (name.startsWith('@')) return [name];
  // Bare short name → try recipe first, then driver.
  return SHORT_PREFIXES.map((p) => `${p}${name}`);
}

async function readPluginMetadata(
  projectDir: string,
  pkgName: string,
): Promise<PluginMetadata | null> {
  const resolver = createRequire(join(projectDir, 'package.json'));
  let pkgJsonPath: string;
  try {
    pkgJsonPath = resolver.resolve(`${pkgName}/package.json`);
  } catch {
    return null;
  }
  const pkgJson = JSON.parse(await readFile(pkgJsonPath, 'utf8')) as {
    deckbake?: PluginMetadata;
  };
  return pkgJson.deckbake ?? null;
}

function installPackage(projectDir: string, pkgName: string): void {
  const pm = detectPm(projectDir);
  const { add } = commandsFor(pm);
  const [bin, ...args] = [...add, pkgName];
  if (!bin) throw new Error('detectPm returned an empty install command');
  const result = spawnSync(bin, args, {
    cwd: projectDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    throw new Error(
      `${bin} ${args.join(' ')} failed with exit ${result.status ?? 'null'}`,
    );
  }
}

async function ensureConfigWithHint(
  projectDir: string,
  pkgName: string,
  configHint: string,
): Promise<void> {
  const configPath = join(projectDir, 'deckbake.config.ts');
  const block = [
    '',
    `  // ${pkgName} — uncomment and configure:`,
    `  // ${configHint},`,
  ].join('\n');
  if (!existsSync(configPath)) {
    const stub = [
      `import { defineConfig } from 'deckbake';`,
      ``,
      `export default defineConfig({`,
      `  plugins: [${block}`,
      `  ],`,
      `});`,
      ``,
    ].join('\n');
    await writeFile(configPath, stub, 'utf8');
    return;
  }
  const text = await readFile(configPath, 'utf8');
  if (text.includes(pkgName)) return; // Already present (commented or not).
  // Naive insertion: append after the last `plugins: [` line. The user
  // can reorganize later.
  const insertAnchor = text.lastIndexOf('plugins: [');
  if (insertAnchor === -1) {
    // Couldn't find an anchor — append the whole block at the bottom for
    // the user to integrate.
    await writeFile(
      configPath,
      `${text}\n// added by 'deckbake add ${pkgName}':\n//   ${configHint}\n`,
      'utf8',
    );
    return;
  }
  const insertAt = insertAnchor + 'plugins: ['.length;
  const next = `${text.slice(0, insertAt)}${block}${text.slice(insertAt)}`;
  await writeFile(configPath, next, 'utf8');
}

function exampleSlideFor(kind: string): string {
  // A minimal example slide that exercises the recipe's inline shape.
  // Recipes are expected to support an `inline:` field by convention; the
  // generated slide errors loudly at first build if they don't, which is
  // the right time to notice.
  return [
    ``,
    `---`,
    `title: ${kind} example`,
    `recipe:`,
    `  ${kind}:`,
    `    inline: |`,
    `      // generated by 'deckbake add ${kind}' — edit me`,
    `      console.log('hello from ${kind}');`,
    `---`,
    ``,
    `# ${kind} example`,
    ``,
    `<!-- replace this with the appropriate <…> component for ${kind} -->`,
    ``,
  ].join('\n');
}

async function appendExampleSlide(
  deckPath: string,
  kind: string,
): Promise<void> {
  const text = await readFile(deckPath, 'utf8');
  if (text.includes(`recipe:\n  ${kind}:`)) return; // Already has one.
  const sep = text.endsWith('\n') ? '' : '\n';
  await writeFile(deckPath, `${text}${sep}${exampleSlideFor(kind)}`, 'utf8');
}

export async function runAdd(opts: AddOptions): Promise<AddResult> {
  const logger = createLogger({ silent: opts.silent });
  const candidates = resolveShortName(opts.name);
  let pkgName: string | null = null;
  let metadata: PluginMetadata | null = null;
  const autoAdded: string[] = [];

  logger.section(`Adding ${opts.name}`);

  // Try installation candidates in order. We probe disk first — if the
  // package is already resolvable (via file: dep, prior `pnpm add`, etc.)
  // we skip the install and proceed with the rest of the add flow. This
  // makes re-runs idempotent and lets unpublished workspaces dogfood the
  // CLI by pre-staging file: links in package.json.
  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      const preInstalled = await readPluginMetadata(opts.projectDir, candidate);
      if (preInstalled) {
        logger.success(`${candidate} already installed; skipping install`);
        metadata = preInstalled;
        pkgName = candidate;
        break;
      }
      logger.info(`  installing ${candidate}...`);
      installPackage(opts.projectDir, candidate);
      metadata = await readPluginMetadata(opts.projectDir, candidate);
      if (metadata) {
        pkgName = candidate;
        logger.success(`installed ${candidate}`);
        break;
      }
      logger.notice(
        `${candidate} installed but has no 'deckbake' metadata; trying next`,
      );
    } catch (err) {
      lastError = err;
    }
  }
  if (!pkgName || !metadata) {
    throw new Error(
      `deckbake add: could not install '${opts.name}'. Tried: ${candidates.join(', ')}. Last error: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`,
    );
  }

  const special = SPECIAL_SCAFFOLDS[pkgName] === true;

  // Wire into slides.md for recipes (generic path; specials handle their
  // own slides.md edits below).
  if (!special && metadata.kind != null && metadata.kind !== '') {
    const r = await addAddon(opts.deckPath, pkgName);
    if (r.changed) logger.success(`added ${pkgName} to slides.md addons:`);
  }

  // Auto-add missing-capability drivers. We don't try to detect which
  // drivers are already registered (the consumer's config.ts state isn't
  // executed at add time) — instead we require first-party recipes to be
  // standalone-runnable (with the implicit local driver). For now, we
  // skip if a first-party recipe declares only universal capabilities.
  const required = metadata.requires?.capabilities ?? [];
  for (const cap of required) {
    const driver = FIRST_PARTY_DRIVER_FOR_CAPABILITY[cap];
    if (!driver) continue;
    if (driver === '@deckbake/driver-local') continue; // implicit; no install
    // Recurse for non-implicit drivers we know how to supply.
    logger.notice(`requires capability '${cap}' — auto-adding ${driver}`);
    const subOpts: AddOptions = {
      projectDir: opts.projectDir,
      deckPath: opts.deckPath,
      name: driver,
      withExample: false,
      ...(opts.silent !== undefined ? { silent: opts.silent } : {}),
    };
    const sub = await runAdd(subOpts);
    autoAdded.push(sub.packageName);
  }

  // Complicated plugins → commented configHint block.
  if (metadata.autoWire === false && metadata.configHint) {
    await ensureConfigWithHint(opts.projectDir, pkgName, metadata.configHint);
    logger.notice(
      `${pkgName} needs explicit config — wrote a commented block to deckbake.config.ts`,
    );
  }

  // Example slide (generic path).
  if (
    !special &&
    opts.withExample &&
    metadata.kind != null &&
    metadata.kind !== ''
  ) {
    await appendExampleSlide(opts.deckPath, metadata.kind);
    logger.success(`appended an example '${metadata.kind}' slide to the deck`);
  }

  // Special-scaffold handlers — recipe-specific post-install setup that
  // goes beyond the generic add flow. They own their slides.md addon
  // and example slide edits.
  if (pkgName === '@deckbake/recipe-playwright-bdd') {
    await scaffoldPlaywrightBdd({
      projectDir: opts.projectDir,
      deckPath: opts.deckPath,
      withExample: opts.withExample,
      ...(opts.silent !== undefined ? { silent: opts.silent } : {}),
    });
  }

  return {
    packageName: pkgName,
    kind: metadata.kind ?? null,
    autoAddedDrivers: autoAdded,
  };
}

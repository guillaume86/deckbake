// Inline gherkin support: write a synth .feature file under
// `<featuresDir>/.synth/<tag>.feature` so the runner's existing glob
// picks it up. The plugin removes the file after the runner finishes
// (success or failure), so the .synth/ directory should be gitignored
// but otherwise stays empty between builds.

import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export interface SynthFeatureArgs {
  readonly featuresDirHost: string;
  readonly tag: string;
  readonly gherkin: string;
}

export interface SynthFeatureHandle {
  readonly hostPath: string;
  cleanup(): Promise<void>;
}

export async function writeSynthFeature(
  args: SynthFeatureArgs,
): Promise<SynthFeatureHandle> {
  // featuresDirHost is always absolute — stage.ts resolvePaths() resolves
  // it against the deck dir before we ever see it.
  const hostPath = join(args.featuresDirHost, '.synth', `${args.tag}.feature`);
  await mkdir(dirname(hostPath), { recursive: true });

  // The gherkin must reference the same @tag the runner greps for.
  // If the user's inline gherkin doesn't include the tag, prepend it on
  // the first Scenario / Scenario Outline so playwright-bdd's --grep
  // matches.
  const tagged = ensureTag(args.gherkin, args.tag);
  await writeFile(hostPath, tagged, 'utf8');

  return {
    hostPath,
    async cleanup() {
      await rm(hostPath, { force: true });
    },
  };
}

function ensureTag(gherkin: string, tag: string): string {
  const tagRe = new RegExp(`(?:^|\\s)@${escapeRegex(tag)}(?:\\s|$)`, 'm');
  if (tagRe.test(gherkin)) return gherkin;
  // Insert `@tag` on the line above the first Scenario / Scenario Outline.
  const lines = gherkin.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line && /^\s*Scenario(?:\s+Outline)?:/.test(line)) {
      const indent = line.match(/^\s*/)?.[0] ?? '';
      lines.splice(i, 0, `${indent}@${tag}`);
      return lines.join('\n');
    }
  }
  // No Scenario line found — prepend the tag and let the runner surface
  // the parse error if any.
  return `@${tag}\n${gherkin}`;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

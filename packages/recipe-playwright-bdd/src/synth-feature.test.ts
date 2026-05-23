import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeSynthFeature } from './synth-feature.js';

let workDir = '';

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'deckbake-synth-'));
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe('writeSynthFeature', () => {
  it('writes to <featuresDir>/.synth/<tag>.feature and cleans up', async () => {
    const handle = await writeSynthFeature({
      featuresDirHost: workDir,
      tag: 'demo',
      gherkin: 'Feature: x\nScenario: y\n  Given z',
    });
    expect(handle.hostPath).toBe(join(workDir, '.synth', 'demo.feature'));
    const written = await readFile(handle.hostPath, 'utf8');
    expect(written).toMatch(/^@demo$/m);
    expect(written).toMatch(/Scenario: y/);

    await handle.cleanup();
    const { existsSync } = await import('node:fs');
    expect(existsSync(handle.hostPath)).toBe(false);
  });

  it('does not duplicate the tag if already present', async () => {
    const handle = await writeSynthFeature({
      featuresDirHost: workDir,
      tag: 'demo',
      gherkin: 'Feature: x\n@demo\nScenario: y\n  Given z',
    });
    const written = await readFile(handle.hostPath, 'utf8');
    const tagOccurrences = written.match(/@demo/g) ?? [];
    expect(tagOccurrences.length).toBe(1);
    await handle.cleanup();
  });

  it('prepends the tag when no Scenario line exists', async () => {
    const handle = await writeSynthFeature({
      featuresDirHost: workDir,
      tag: 'demo',
      gherkin: 'this is malformed',
    });
    const written = await readFile(handle.hostPath, 'utf8');
    expect(written.startsWith('@demo\n')).toBe(true);
    await handle.cleanup();
  });
});

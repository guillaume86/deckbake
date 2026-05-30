import { describe, expect, it } from 'vitest';
import type { DeckbakePlugin } from './types.js';
import { validateCapabilities } from './validate-capabilities.js';

function plugin(
  name: string,
  caps?: { provides?: string[]; requires?: string[] },
): DeckbakePlugin {
  return { name, ...(caps ? { capabilities: caps } : {}) };
}

describe('validateCapabilities', () => {
  it('returns no issues when no plugin declares capabilities', () => {
    expect(validateCapabilities([plugin('a'), plugin('b')])).toEqual([]);
  });

  it('returns no issues when every required capability is provided', () => {
    const issues = validateCapabilities([
      plugin('driver', { provides: ['exec', 'interactive-shell'] }),
      plugin('recipe', { requires: ['exec', 'interactive-shell'] }),
    ]);
    expect(issues).toEqual([]);
  });

  it('reports a missing capability with the requiring plugin name', () => {
    const issues = validateCapabilities([
      plugin('driver-local', { provides: ['exec'] }),
      plugin('recipe-asciinema', {
        requires: ['exec', 'interactive-shell'],
      }),
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/recipe-asciinema/);
    expect(issues[0]).toMatch(/interactive-shell/);
    expect(issues[0]).toMatch(/provided: exec/);
  });

  it('aggregates the provided set across multiple drivers', () => {
    const issues = validateCapabilities([
      plugin('driver-a', { provides: ['exec'] }),
      plugin('driver-b', { provides: ['interactive-shell'] }),
      plugin('recipe', { requires: ['exec', 'interactive-shell'] }),
    ]);
    expect(issues).toEqual([]);
  });

  it('reports one issue per missing requirement', () => {
    const issues = validateCapabilities([
      plugin('recipe', { requires: ['cap-a', 'cap-b', 'cap-c'] }),
    ]);
    expect(issues).toHaveLength(3);
  });

  it('reports "none" when no driver is registered', () => {
    const issues = validateCapabilities([
      plugin('recipe', { requires: ['exec'] }),
    ]);
    expect(issues[0]).toMatch(/provided: none/);
  });

  it('treats undeclared capabilities as neither providing nor requiring', () => {
    const issues = validateCapabilities([
      plugin('legacy-plugin'),
      plugin('recipe', { requires: ['exec'] }),
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/provided: none/);
  });

  // The playwright-bdd ↔ driver contract: playwright-bdd requires
  // 'compose-overrides', which only driver-compose provides. driver-local
  // (exec + interactive-shell only) must NOT satisfy it.
  describe('compose-overrides contract', () => {
    it('passes when driver-compose is registered alongside playwright-bdd', () => {
      const issues = validateCapabilities([
        plugin('driver-compose', {
          provides: ['exec', 'interactive-shell', 'compose-overrides'],
        }),
        plugin('recipe-playwright-bdd', { requires: ['compose-overrides'] }),
      ]);
      expect(issues).toEqual([]);
    });

    it('fails when only driver-local is registered alongside playwright-bdd', () => {
      const issues = validateCapabilities([
        plugin('driver-local', { provides: ['exec', 'interactive-shell'] }),
        plugin('recipe-playwright-bdd', { requires: ['compose-overrides'] }),
      ]);
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatch(/recipe-playwright-bdd/);
      expect(issues[0]).toMatch(/compose-overrides/);
    });
  });
});

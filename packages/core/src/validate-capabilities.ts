import type { DeckbakePlugin } from './types.js';

// Checks the capability contract between drivers and recipes. Called from
// the runtime before any lifecycle hooks fire — capability mismatches must
// be loud and early, not surface as runtime exec errors later.
//
// Rules:
//   - A plugin's `capabilities.requires` must be a subset of the union of
//     every registered plugin's `capabilities.provides`.
//   - A plugin can provide and require simultaneously (e.g. a future
//     "wrapper" plugin), but self-satisfying isn't special-cased — if X
//     requires C and X provides C, X still validates.
//   - Plugins without a `capabilities` field neither provide nor require.
export function validateCapabilities(
  plugins: readonly DeckbakePlugin[],
): string[] {
  const provided = new Set<string>();
  for (const plugin of plugins) {
    for (const cap of plugin.capabilities?.provides ?? []) {
      provided.add(cap);
    }
  }

  const issues: string[] = [];
  for (const plugin of plugins) {
    for (const cap of plugin.capabilities?.requires ?? []) {
      if (!provided.has(cap)) {
        const knownList =
          provided.size === 0 ? 'none' : [...provided].sort().join(', ');
        issues.push(
          `${plugin.name}: requires capability '${cap}' but no registered plugin provides it (provided: ${knownList})`,
        );
      }
    }
  }
  return issues;
}

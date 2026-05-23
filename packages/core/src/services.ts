import type { ServiceHandle, ServiceRegistry } from './types.js';

export function createServiceRegistry(): ServiceRegistry {
  const map = new Map<string, ServiceHandle>();
  return {
    set(ref, handle) {
      map.set(ref, handle);
    },
    get(ref) {
      return map.get(ref);
    },
    require(ref) {
      const handle = map.get(ref);
      if (!handle) {
        throw new Error(
          `service '${ref}' is not registered (known: ${[...map.keys()].join(', ') || 'none'})`,
        );
      }
      return handle;
    },
    list() {
      return [...map.keys()];
    },
  };
}

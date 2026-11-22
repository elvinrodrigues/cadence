// Drops repeat calls for a key while the first one is still running,
// so rapid double-clicks send one request and show one toast.
export function createInFlight() {
  const active = new Set<string>();
  return async function run(key: string, fn: () => Promise<void>): Promise<void> {
    if (active.has(key)) return;
    active.add(key);
    try {
      await fn();
    } finally {
      active.delete(key);
    }
  };
}

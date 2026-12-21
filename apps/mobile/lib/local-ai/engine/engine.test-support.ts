import type { LocalStore } from "./local-store";

/** A store in memory, shared by every engine built on it the way launches share the phone's files. */
export function memoryStore(): LocalStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    async get(key) {
      return values.get(key) ?? null;
    },
    async set(key, value) {
      values.set(key, value);
    },
    async remove(key) {
      values.delete(key);
    },
  };
}

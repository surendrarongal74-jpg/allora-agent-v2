import { bestEffort } from "@rakazo/logging/best-effort";
import * as SecureStore from "expo-secure-store";
import type { ExecutionMode } from "./execution-mode";

/** A choice kept on this device, read once at start and written in order. */
export type DeviceChoice<T extends string> = {
  get(): T | null;
  subscribe(listener: () => void): () => void;
  load(): Promise<T | null>;
  set(next: T | null): Promise<void>;
};

export function createDeviceChoice<T extends string>(
  key: string,
  parse: (stored: string) => T | null,
): DeviceChoice<T> {
  let value: T | null = null;
  let writes = Promise.resolve();
  let loaded: Promise<T | null> | null = null;
  const listeners = new Set<() => void>();

  function update(next: T | null) {
    value = next;
    for (const listener of listeners) listener();
  }

  return {
    get: () => value,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load() {
      loaded ??= (async () => {
        const pending = writes;
        const stored = await bestEffort(`read preference ${key}`, SecureStore.getItemAsync(key));
        // A choice made while storage was loading takes precedence.
        if (writes === pending && typeof stored === "string") update(parse(stored));
        return value;
      })();
      return loaded;
    },
    async set(next) {
      writes = writes.then(async () => {
        await bestEffort(
          `save preference ${key}`,
          next === null ? SecureStore.deleteItemAsync(key) : SecureStore.setItemAsync(key, next),
        );
      });
      update(next);
      await writes;
    },
  };
}

const MODES: readonly ExecutionMode[] = ["local", "cloud", "hybrid"];

/** Where chats are answered on this device. Unset means cloud, the behaviour before local AI. */
export const executionModeChoice = createDeviceChoice<ExecutionMode>(
  "local-ai.execution-mode",
  (stored) => MODES.find((mode) => mode === stored) ?? null,
);

/** The on-device model chats use, by catalogue id. */
export const localChatModelChoice = createDeviceChoice<string>("local-ai.chat-model", (stored) =>
  stored.trim() ? stored.trim() : null,
);

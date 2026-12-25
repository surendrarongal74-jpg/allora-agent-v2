import type { LocalModelRuntime } from "../runtime/local-model-runtime";

let runtime: Promise<LocalModelRuntime> | undefined;

/** Picks and loads the native runtime the first time local AI is used, so it stays out of app startup. */
export function loadLocalModelRuntime(): Promise<LocalModelRuntime> {
  runtime ??= import("./llama-cpp/llama-cpp-runtime").then(({ createDefaultLlamaCppRuntime }) =>
    createDefaultLlamaCppRuntime(),
  );
  return runtime;
}

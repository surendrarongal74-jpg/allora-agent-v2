import type { initLlama, LlamaContext } from "llama.rn";
import type {
  LocalGenerateRequest,
  LocalGenerateResult,
  LocalLoadOptions,
  LocalModelHandle,
  LocalModelRuntime,
} from "../../runtime/local-model-runtime";

type LlamaLibrary = { initLlama: typeof initLlama };
type LlamaSession = Pick<LlamaContext, "completion" | "stopCompletion" | "release">;

export function createLlamaCppRuntime(library: LlamaLibrary): LocalModelRuntime {
  const sessions = new Map<string, LlamaSession>();
  let nextId = 0;

  function session(handle: LocalModelHandle): LlamaSession {
    const found = sessions.get(handle.id);
    if (!found) throw new Error(`Local model ${handle.id} is not loaded`);
    return found;
  }

  return {
    async load(path: string, options: LocalLoadOptions) {
      const context = await library.initLlama({
        model: path,
        n_ctx: options.contextTokens,
        n_gpu_layers: options.gpuLayers,
        n_threads: options.threads,
        use_mmap: options.useMmap,
      });
      nextId += 1;
      const handle = { id: String(nextId) };
      sessions.set(handle.id, context);
      return handle;
    },

    async generate(handle, request: LocalGenerateRequest, onText): Promise<LocalGenerateResult> {
      const context = session(handle);
      if (request.signal.aborted) return { text: "", stopped: true };
      const stop = () => context.stopCompletion();
      request.signal.addEventListener("abort", stop, { once: true });
      try {
        const result = await context.completion(
          {
            messages: request.messages,
            n_predict: request.maxTokens,
            temperature: request.temperature,
            stop: request.stop,
          },
          (data) => {
            if (data.token) onText(data.token);
          },
        );
        return {
          text: result.text,
          stopped: result.interrupted || request.signal.aborted,
          usage: {
            promptTokens: result.tokens_evaluated,
            completionTokens: result.tokens_predicted,
          },
        };
      } finally {
        request.signal.removeEventListener("abort", stop);
      }
    },

    async unload(handle) {
      const context = sessions.get(handle.id);
      if (!context) return;
      sessions.delete(handle.id);
      await context.release();
    },
  };
}

export async function createDefaultLlamaCppRuntime(): Promise<LocalModelRuntime> {
  return createLlamaCppRuntime(await import("llama.rn"));
}

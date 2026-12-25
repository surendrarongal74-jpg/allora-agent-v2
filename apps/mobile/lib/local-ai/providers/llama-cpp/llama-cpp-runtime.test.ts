import { deferred } from "@rakazo/core/test-async";
import { describe, expect, test, vi } from "vitest";
import { createLlamaCppRuntime } from "./llama-cpp-runtime";

const loadOptions = { contextTokens: 4096, gpuLayers: 99, threads: 4, useMmap: true };

function fakeLibrary(
  completion: (
    params: unknown,
    onToken: (data: { token: string }) => void,
  ) => Promise<{
    text: string;
    interrupted: boolean;
    tokens_evaluated: number;
    tokens_predicted: number;
  }>,
) {
  const context = {
    completion: vi.fn(completion),
    stopCompletion: vi.fn(async () => {}),
    release: vi.fn(async () => {}),
  };
  const initLlama = vi.fn(async () => context);
  // biome-ignore lint/suspicious/noExplicitAny: the fake stands in for the native context.
  return { library: { initLlama } as any, initLlama, context };
}

describe("createLlamaCppRuntime", () => {
  test("loads with the chosen settings and streams the model's text", async () => {
    const { library, initLlama } = fakeLibrary(async (_params, onToken) => {
      onToken({ token: "Hel" });
      onToken({ token: "lo" });
      return { text: "Hello", interrupted: false, tokens_evaluated: 7, tokens_predicted: 2 };
    });
    const runtime = createLlamaCppRuntime(library);

    const handle = await runtime.load("/models/small.gguf", loadOptions);
    const pieces: string[] = [];
    const result = await runtime.generate(
      handle,
      {
        messages: [{ role: "user", content: "Hi" }],
        maxTokens: 64,
        temperature: 0.7,
        signal: new AbortController().signal,
      },
      (text) => pieces.push(text),
    );

    expect(initLlama).toHaveBeenCalledWith({
      model: "/models/small.gguf",
      n_ctx: 4096,
      n_gpu_layers: 99,
      n_threads: 4,
      use_mmap: true,
    });
    expect(pieces).toEqual(["Hel", "lo"]);
    expect(result).toEqual({
      text: "Hello",
      stopped: false,
      usage: { promptTokens: 7, completionTokens: 2 },
    });
  });

  test("aborting the request stops the model and reports it stopped", async () => {
    const finished = deferred<{
      text: string;
      interrupted: boolean;
      tokens_evaluated: number;
      tokens_predicted: number;
    }>();
    const { library, context } = fakeLibrary(() => finished.promise);
    context.stopCompletion.mockImplementation(async () => {
      finished.resolve({
        text: "Partial",
        interrupted: true,
        tokens_evaluated: 7,
        tokens_predicted: 1,
      });
    });
    const runtime = createLlamaCppRuntime(library);
    const handle = await runtime.load("/models/small.gguf", loadOptions);
    const controller = new AbortController();

    const generating = runtime.generate(
      handle,
      { messages: [], maxTokens: 64, temperature: 0.7, signal: controller.signal },
      () => {},
    );
    controller.abort();

    await expect(generating).resolves.toMatchObject({ text: "Partial", stopped: true });
    expect(context.stopCompletion).toHaveBeenCalledOnce();
  });

  test("unloading releases the model and refuses later requests", async () => {
    const { library, context } = fakeLibrary(async () => ({
      text: "",
      interrupted: false,
      tokens_evaluated: 0,
      tokens_predicted: 0,
    }));
    const runtime = createLlamaCppRuntime(library);
    const handle = await runtime.load("/models/small.gguf", loadOptions);

    await runtime.unload(handle);

    expect(context.release).toHaveBeenCalledOnce();
    await expect(
      runtime.generate(
        handle,
        { messages: [], maxTokens: 1, temperature: 0, signal: new AbortController().signal },
        () => {},
      ),
    ).rejects.toThrow("not loaded");
  });
});

import { deferred } from "@rakazo/core/test-async";
import { describe, expect, test, vi } from "vitest";
import { InsufficientMemory } from "../policy/load-preflight";
import { createLlamaCppRuntime } from "../providers/llama-cpp/llama-cpp-runtime";
import type { LoadPreflight } from "./local-inference";
import { InferenceFailed, LoadAbandoned, LocalInference, NoModelLoaded } from "./local-inference";
import { InvalidModelFile } from "./model-file";
import { ggufHeader, memoryFiles } from "./model-file.test-support";

/**
 * The facade over the real llama.cpp adapter, with only the native library replaced: a stand-in that
 * records what native code would be asked to do and how many contexts it holds.
 */

const MODEL = "file:///models/tiny.gguf";
const BAD = "file:///models/not-a-model.gguf";

type Completion = (
  params: { n_predict?: number },
  onToken: (data: { token: string }) => void,
) => Promise<{ text: string; interrupted: boolean }>;

function nativeLibrary(completion: Completion = streamWords(["Hello", ",", " world"])) {
  const events: string[] = [];
  let live = 0;
  let mostLive = 0;
  const contexts: {
    completion: ReturnType<typeof vi.fn>;
    stopCompletion: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  }[] = [];
  const initLlama = vi.fn(
    async (params: { model: string; n_gpu_layers: number; n_ctx: number }) => {
      events.push(`init gpu=${params.n_gpu_layers} ctx=${params.n_ctx}`);
      live += 1;
      mostLive = Math.max(mostLive, live);
      const context = {
        completion: vi.fn(completion),
        stopCompletion: vi.fn(async () => {
          events.push("stop");
        }),
        release: vi.fn(async () => {
          events.push("release");
          live -= 1;
        }),
      };
      contexts.push(context);
      return context;
    },
  );
  return {
    // biome-ignore lint/suspicious/noExplicitAny: the stand-in replaces the native module.
    library: { initLlama } as any,
    initLlama,
    events,
    contexts,
    live: () => live,
    mostLive: () => mostLive,
  };
}

function streamWords(words: string[]): Completion {
  return async (_params, onToken) => {
    for (const token of words) onToken({ token });
    return { text: words.join(""), interrupted: false };
  };
}

function inference(native = nativeLibrary(), preflight?: LoadPreflight) {
  const { bytes, completeBytes } = ggufHeader({ architecture: "llama", contextLength: 8192 });
  const files = memoryFiles({
    [MODEL]: { bytes, size: completeBytes },
    [BAD]: { bytes: new TextEncoder().encode("<html>404 Not Found</html> padded to be long") },
  });
  const runtime = createLlamaCppRuntime(native.library);
  return {
    local: new LocalInference({ runtime: async () => runtime, openFile: files, preflight }),
    native,
    files,
    size: completeBytes,
  };
}

async function collect(stream: AsyncIterable<string>): Promise<string[]> {
  const pieces: string[] = [];
  for await (const piece of stream) pieces.push(piece);
  return pieces;
}

describe("LocalInference loading", () => {
  test("loads a valid GGUF file on the CPU, within the context it was trained with", async () => {
    const { local, native, size } = inference();

    const loaded = await local.load(MODEL, { contextTokens: 32_768, expectedBytes: size });

    expect(local.isLoaded()).toBe(true);
    expect(loaded.options).toMatchObject({ gpuLayers: 0, contextTokens: 8192, useMmap: true });
    expect(native.events).toEqual(["init gpu=0 ctx=8192"]);
  });

  test("refuses a file that is not GGUF without reaching native code", async () => {
    const { local, native, files } = inference();

    await expect(local.load(BAD)).rejects.toBeInstanceOf(InvalidModelFile);

    expect(native.initLlama).not.toHaveBeenCalled();
    expect(local.isLoaded()).toBe(false);
    expect(files.closed()).toBe(1);
  });

  test("refuses a partial copy of a valid file", async () => {
    const { local, native, size } = inference();
    await expect(local.load(MODEL, { expectedBytes: size * 2 })).rejects.toMatchObject({
      reason: "size_mismatch",
    });
    expect(native.initLlama).not.toHaveBeenCalled();
  });

  test("falls back to the CPU when the GPU load fails", async () => {
    const native = nativeLibrary();
    native.initLlama.mockRejectedValueOnce(new Error("GPU backend failed to initialise"));
    const { local } = inference(native);

    const loaded = await local.load(MODEL, { gpuLayers: 99 });

    expect(loaded).toMatchObject({ fellBackToCpu: true, options: { gpuLayers: 0 } });
    expect(native.initLlama.mock.calls.map(([params]) => params.n_gpu_layers)).toEqual([99, 0]);
  });

  test("refuses a load the phone has no memory for, before native code runs", async () => {
    const native = nativeLibrary();
    const { local } = inference(native, () => {
      throw new InsufficientMemory(3e9, 1e9);
    });

    await expect(local.load(MODEL)).rejects.toBeInstanceOf(InsufficientMemory);
    expect(native.initLlama).not.toHaveBeenCalled();
  });

  test("uses the smaller context the memory check settles on", async () => {
    const { local, native } = inference(nativeLibrary(), (_file, options) => ({
      ...options,
      contextTokens: 2048,
    }));
    await local.load(MODEL, { contextTokens: 8192 });
    expect(native.events).toEqual(["init gpu=0 ctx=2048"]);
  });

  test("frees a model that arrives after its load was abandoned", async () => {
    const native = nativeLibrary();
    const arrival = deferred<unknown>();
    native.initLlama.mockImplementationOnce(async () => {
      await arrival.promise;
      return { completion: vi.fn(), stopCompletion: vi.fn(), release: vi.fn(async () => {}) };
    });
    const { local } = inference(native);
    const controller = new AbortController();

    const loading = local.load(MODEL, { signal: controller.signal });
    await vi.waitFor(() => expect(native.initLlama).toHaveBeenCalledOnce());
    controller.abort();
    await expect(loading).rejects.toBeInstanceOf(LoadAbandoned);

    // The next load does not wait for the stuck one.
    await local.load(MODEL);
    expect(local.isLoaded()).toBe(true);

    arrival.resolve(undefined);
    const late = await native.initLlama.mock.results[0]?.value;
    await vi.waitFor(() => expect(late.release).toHaveBeenCalledOnce());
  });
});

describe("LocalInference answering", () => {
  test("streams the answer piece by piece and settles with the whole text", async () => {
    const { local } = inference();
    await local.load(MODEL);

    const stream = local.generate("Say hello");

    expect(await collect(stream)).toEqual(["Hello", ",", " world"]);
    expect(await stream.result).toMatchObject({ text: "Hello, world", stopped: false });
  });

  test("cancel stops the native completion and keeps what was written", async () => {
    const finished = deferred<{ text: string; interrupted: boolean }>();
    const native = nativeLibrary(async (_params, onToken) => {
      onToken({ token: "Partial" });
      return finished.promise;
    });
    const { local } = inference(native);
    await local.load(MODEL);
    native.contexts[0]?.stopCompletion.mockImplementation(async () => {
      finished.resolve({ text: "Partial", interrupted: true });
    });

    const stream = local.generate("Write a long story");
    const reading = collect(stream);
    await vi.waitFor(() => expect(native.contexts[0]?.completion).toHaveBeenCalled());
    await local.cancel();

    expect(await reading).toEqual(["Partial"]);
    expect(await stream.result).toMatchObject({ text: "Partial", stopped: true });
    expect(native.contexts[0]?.stopCompletion).toHaveBeenCalledOnce();
    expect(local.isLoaded()).toBe(true);
  });

  test("breaking out of the loop cancels the answer", async () => {
    const finished = deferred<{ text: string; interrupted: boolean }>();
    const native = nativeLibrary(async (_params, onToken) => {
      onToken({ token: "One" });
      onToken({ token: "Two" });
      return finished.promise;
    });
    const { local } = inference(native);
    await local.load(MODEL);
    native.contexts[0]?.stopCompletion.mockImplementation(async () => {
      finished.resolve({ text: "OneTwo", interrupted: true });
    });

    const stream = local.generate("Count");
    for await (const piece of stream) {
      expect(piece).toBe("One");
      break;
    }

    await expect(stream.result).resolves.toMatchObject({ stopped: true });
  });

  test("a native failure while answering releases the model so it can be loaded again", async () => {
    const native = nativeLibrary(async () => {
      throw new Error("llama_decode failed");
    });
    const { local } = inference(native);
    await local.load(MODEL);

    const stream = local.generate("Hi");

    await expect(collect(stream)).rejects.toBeInstanceOf(InferenceFailed);
    expect(local.isLoaded()).toBe(false);
    expect(native.live()).toBe(0);
    await expect(local.generate("Hi again").result).rejects.toBeInstanceOf(NoModelLoaded);

    native.initLlama.mockClear();
    await local.load(MODEL);
    expect(native.initLlama).toHaveBeenCalledOnce();
  });
});

describe("LocalInference releasing", () => {
  test("unload frees the native context and later answers are refused", async () => {
    const { local, native } = inference();
    await local.load(MODEL);

    await local.unload();

    expect(native.contexts[0]?.release).toHaveBeenCalledOnce();
    expect(native.live()).toBe(0);
    expect(local.isLoaded()).toBe(false);
    await expect(local.generate("Hi").result).rejects.toBeInstanceOf(NoModelLoaded);
    await local.unload();
  });

  test("unloading mid-answer stops the completion before releasing", async () => {
    const finished = deferred<{ text: string; interrupted: boolean }>();
    const native = nativeLibrary(() => finished.promise);
    const { local } = inference(native);
    await local.load(MODEL);
    native.contexts[0]?.stopCompletion.mockImplementation(async () => {
      native.events.push("stop");
      finished.resolve({ text: "", interrupted: true });
    });

    const stream = local.generate("Hi");
    await vi.waitFor(() => expect(native.contexts[0]?.completion).toHaveBeenCalled());
    await local.unload();

    await expect(stream.result).resolves.toMatchObject({ stopped: true });
    expect(native.events).toEqual(["init gpu=0 ctx=2048", "stop", "release"]);
  });

  test("repeated loads and unloads never hold two contexts and leak none", async () => {
    const { local, native } = inference();

    for (let round = 0; round < 5; round += 1) {
      await local.load(MODEL);
      expect(await collect(local.generate(`Round ${round}`))).toHaveLength(3);
      await local.unload();
    }
    await Promise.all([local.load(MODEL), local.load(MODEL), local.load(MODEL)]);
    await local.unload();

    expect(native.initLlama).toHaveBeenCalledTimes(8);
    expect(native.contexts.every((context) => context.release.mock.calls.length === 1)).toBe(true);
    expect(native.mostLive()).toBe(1);
    expect(native.live()).toBe(0);
  });

  test("memory pressure frees the loaded model, and is a no-op when nothing is loaded", async () => {
    const { local, native } = inference();
    expect(await local.releaseForMemory()).toBe(false);

    await local.load(MODEL);
    expect(await local.releaseForMemory()).toBe(true);

    expect(native.live()).toBe(0);
    expect(local.isLoaded()).toBe(false);
  });
});

import { anySignal, withAbort } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import type {
  LocalChatMessage,
  LocalGenerateResult,
  LocalLoadOptions,
  LocalModelHandle,
  LocalModelRuntime,
} from "./local-model-runtime";
import type { ModelFileSummary, OpenModelFile } from "./model-file";
import { inspectModelFile } from "./model-file";

/**
 * One model on the phone, whatever runtime runs it: load a file, stream an answer, cancel it, unload.
 *
 * - One model is held at a time, and loads, answers and unloads run one after another, so native code
 *   never sees a release in the middle of an answer or two contexts at once.
 * - A file is checked (GGUF header, tensor table, expected size) before native code opens it.
 * - The CPU is the baseline. A load asked to use the GPU tries again on the CPU when the GPU fails.
 * - An answer that fails in native code releases the model, so the next load starts clean.
 */

/** No model is loaded, or it was released after an error or for memory. */
export class NoModelLoaded extends Error {
  constructor() {
    super("No local model is loaded");
    this.name = "NoModelLoaded";
  }
}

/** The model failed while answering; it has been released and must be loaded again. */
export class InferenceFailed extends Error {
  constructor(override readonly cause: unknown) {
    super(`Local model failed while answering: ${cause instanceof Error ? cause.message : cause}`);
    this.name = "InferenceFailed";
  }
}

/** The caller gave up on the load (its deadline passed); a model arriving later is released. */
export class LoadAbandoned extends Error {
  constructor() {
    super("The load was abandoned");
    // An abort, so best-effort cleanup that sees it does not report it as a failure.
    this.name = "AbortError";
  }
}

/** The safe default: CPU only, a small context, weights mapped from disk rather than copied. */
export const CPU_BASELINE: LocalLoadOptions = {
  contextTokens: 2048,
  gpuLayers: 0,
  threads: 4,
  useMmap: true,
};

export type LoadRequest = Partial<LocalLoadOptions> & {
  /** The size a complete copy of the file has; anything else is refused. */
  expectedBytes?: number;
  /** Load again on the CPU when a GPU load fails. On by default. */
  fallbackToCpu?: boolean;
  signal?: AbortSignal;
};

/**
 * Checks the settings against the phone's memory right before loading. Returns the settings to use
 * (a smaller context when that is what fits) or throws to refuse the load.
 */
export type LoadPreflight = (
  file: ModelFileSummary,
  options: LocalLoadOptions,
) => LocalLoadOptions | Promise<LocalLoadOptions>;

export type LoadedModel = {
  path: string;
  options: LocalLoadOptions;
  file: ModelFileSummary;
  /** The GPU load failed and the CPU took over. */
  fellBackToCpu: boolean;
};

export type GenerateParams = {
  maxTokens?: number;
  temperature?: number;
  stop?: string[];
  signal?: AbortSignal;
  /** Called with each piece as the native callback delivers it, before the stream reads it. */
  onText?: (text: string) => void;
};

/** The answer's text, piece by piece as the model writes it. `result` settles when it ends. */
export type TextStream = AsyncIterable<string> & { result: Promise<LocalGenerateResult> };

export type LocalInferenceOptions = {
  runtime: () => Promise<LocalModelRuntime>;
  openFile: OpenModelFile;
  preflight?: LoadPreflight;
};

type Active = { runtime: LocalModelRuntime; handle: LocalModelHandle; model: LoadedModel };
type Generation = { controller: AbortController; settled: Promise<unknown> };

const DEFAULT_MAX_TOKENS = 512;
const DEFAULT_TEMPERATURE = 0.7;
const settle = () => undefined;

export class LocalInference {
  private active: Active | null = null;
  private readonly generations = new Set<Generation>();
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: LocalInferenceOptions) {}

  isLoaded(): boolean {
    return this.active !== null;
  }

  get loaded(): LoadedModel | null {
    return this.active?.model ?? null;
  }

  /** Loads the file, replacing any model already loaded. */
  load(modelPath: string, request: LoadRequest = {}): Promise<LoadedModel> {
    this.stopGeneration();
    return this.exclusive(async () => {
      await this.release();
      const { expectedBytes, fallbackToCpu = true, signal, ...settings } = request;
      const file = await inspectModelFile(this.options.openFile, modelPath, { expectedBytes });
      let options: LocalLoadOptions = { ...CPU_BASELINE, ...definedOnly(settings) };
      if (file.trainedContextTokens !== undefined) {
        options.contextTokens = Math.min(options.contextTokens, file.trainedContextTokens);
      }
      options = (await this.options.preflight?.(file, options)) ?? options;
      const runtime = await this.options.runtime();

      let fellBackToCpu = false;
      let handle: LocalModelHandle;
      try {
        handle = await this.nativeLoad(runtime, modelPath, options, signal);
      } catch (error) {
        if (error instanceof LoadAbandoned || options.gpuLayers === 0 || !fallbackToCpu) {
          throw error;
        }
        options = { ...options, gpuLayers: 0 };
        fellBackToCpu = true;
        handle = await this.nativeLoad(runtime, modelPath, options, signal);
      }
      const model: LoadedModel = { path: modelPath, options, file, fellBackToCpu };
      this.active = { runtime, handle, model };
      return model;
    });
  }

  /** Answers a prompt or a conversation. Breaking out of the loop cancels the answer. */
  generate(input: string | LocalChatMessage[], params: GenerateParams = {}): TextStream {
    const controller = new AbortController();
    const signal = params.signal
      ? anySignal([params.signal, controller.signal])
      : controller.signal;
    const channel = new TextChannel(() => controller.abort());
    const messages: LocalChatMessage[] =
      typeof input === "string" ? [{ role: "user", content: input }] : input;

    const result = this.exclusive(async () => {
      const active = this.active;
      if (!active) throw new NoModelLoaded();
      try {
        return await active.runtime.generate(
          active.handle,
          {
            messages,
            maxTokens: params.maxTokens ?? DEFAULT_MAX_TOKENS,
            temperature: params.temperature ?? DEFAULT_TEMPERATURE,
            stop: params.stop,
            signal,
          },
          (text) => {
            params.onText?.(text);
            channel.push(text);
          },
        );
      } catch (error) {
        // Native state after a failed answer cannot be trusted; free it so the next load starts clean.
        await this.release();
        throw new InferenceFailed(error);
      }
    });
    const generation: Generation = { controller, settled: result.then(settle, settle) };
    this.generations.add(generation);
    void generation.settled.then(() => this.generations.delete(generation));
    result.then(
      () => channel.close(),
      (error: unknown) => channel.fail(error),
    );
    return { [Symbol.asyncIterator]: () => channel.iterator(), result };
  }

  /** Stops the answer being written, keeping what was written so far. Resolves once it has stopped. */
  async cancel(): Promise<void> {
    await this.stopGeneration();
  }

  /** Stops any answer and frees the model. Safe to call when nothing is loaded. */
  unload(): Promise<void> {
    this.stopGeneration();
    return this.exclusive(() => this.release());
  }

  /** The phone is short of memory: free the model. Resolves true when there was one to free. */
  async releaseForMemory(): Promise<boolean> {
    if (!this.active) return false;
    await this.unload();
    return true;
  }

  /** Stops every answer, running or queued. */
  private stopGeneration(): Promise<unknown> {
    const running = [...this.generations];
    for (const generation of running) generation.controller.abort();
    return Promise.all(running.map((generation) => generation.settled));
  }

  private async release(): Promise<void> {
    const active = this.active;
    if (!active) return;
    this.active = null;
    await bestEffort("release the local model", active.runtime.unload(active.handle));
  }

  private async nativeLoad(
    runtime: LocalModelRuntime,
    path: string,
    options: LocalLoadOptions,
    signal: AbortSignal | undefined,
  ): Promise<LocalModelHandle> {
    if (signal?.aborted) throw new LoadAbandoned();
    const pending = runtime.load(path, options);
    if (!signal) return pending;
    try {
      return await withAbort(pending, signal);
    } catch (error) {
      if (!signal.aborted) throw error;
      // Native code cannot be interrupted; whatever it loads after the caller gave up is freed.
      void bestEffort(
        "release a model loaded after its load was abandoned",
        pending.then((handle) => runtime.unload(handle)),
      );
      throw new LoadAbandoned();
    }
  }

  /** Runs `work` after everything queued before it, so native calls never overlap. */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work);
    this.tail = run.then(settle, settle);
    return run;
  }
}

function definedOnly(settings: Partial<LocalLoadOptions>): Partial<LocalLoadOptions> {
  return Object.fromEntries(
    Object.entries(settings).filter(([, value]) => value !== undefined),
  ) as Partial<LocalLoadOptions>;
}

/** Pieces of text pushed by native callbacks, read by one `for await` loop. */
class TextChannel {
  private readonly pieces: string[] = [];
  private waiting: (() => void) | null = null;
  private ended = false;
  private failure: { error: unknown } | null = null;

  constructor(private readonly onReturn: () => void) {}

  push(text: string): void {
    if (this.ended) return;
    this.pieces.push(text);
    this.wake();
  }

  close(): void {
    this.ended = true;
    this.wake();
  }

  fail(error: unknown): void {
    this.failure = { error };
    this.close();
  }

  iterator(): AsyncIterator<string> {
    return {
      next: async () => {
        while (this.pieces.length === 0 && !this.ended) {
          await new Promise<void>((resolve) => {
            this.waiting = resolve;
          });
        }
        const piece = this.pieces.shift();
        if (piece !== undefined) return { value: piece, done: false };
        if (this.failure) throw this.failure.error;
        return { value: undefined, done: true };
      },
      return: async () => {
        if (!this.ended) this.onReturn();
        this.ended = true;
        this.pieces.length = 0;
        return { value: undefined, done: true };
      },
    };
  }

  private wake(): void {
    const waiting = this.waiting;
    this.waiting = null;
    waiting?.();
  }
}

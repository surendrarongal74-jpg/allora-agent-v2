import type { LocalModelEngine } from "../engine/model-engine";
import type { GenerationMetric } from "./metrics";
import { startGenerationTimer } from "./metrics";

/** Short, fixed prompts, so runs on different phones and builds compare. */
export const BENCHMARK_PROMPTS = [
  "Reply with one short sentence: what is the capital of France?",
  "List three primary colours, separated by commas.",
  "Write two sentences about why the sky looks blue.",
] as const;

const BENCHMARK_REPLY_TOKENS = 64;

export type BenchmarkSummary = {
  modelId: string;
  runs: number;
  /** Medians across the runs; absent when no run measured it. */
  loadMs?: number;
  firstTokenMs?: number;
  tokensPerSecond?: number;
  metrics: GenerationMetric[];
};

type BenchmarkEngine = Pick<LocalModelEngine, "load" | "unload" | "generate" | "loadedModelId">;

/**
 * Runs each prompt against the loaded model through the phone's runtime, loading it fresh for each
 * run so the load is measured too. Nothing is saved to a conversation. Resolves null when no model
 * is loaded. The model is left loaded afterwards.
 */
export async function runBenchmark({
  engine,
  now,
  prompts = BENCHMARK_PROMPTS,
  signal,
}: {
  engine: BenchmarkEngine;
  now: () => number;
  prompts?: readonly string[];
  signal?: AbortSignal;
}): Promise<BenchmarkSummary | null> {
  const modelId = engine.loadedModelId;
  if (!modelId) return null;
  const metrics: GenerationMetric[] = [];

  for (const prompt of prompts) {
    if (signal?.aborted) break;
    await engine.unload();
    const loadStarted = now();
    const outcome = await engine.load(modelId);
    if (outcome.kind !== "loaded") {
      metrics.push(
        startGenerationTimer(now, modelId).finish({
          outcome: "error",
          errorCode: outcome.kind === "failed" ? outcome.reason : outcome.kind,
          backgrounded: false,
        }),
      );
      break;
    }
    const loadMs = now() - loadStarted;
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const timing = startGenerationTimer(now, modelId, loadMs);
    try {
      const result = await engine.generate(
        {
          messages: [{ role: "user", content: prompt }],
          maxTokens: BENCHMARK_REPLY_TOKENS,
          temperature: 0,
          signal: controller.signal,
        },
        () => timing.token(),
      );
      metrics.push(
        timing.finish({
          outcome: result.stopped ? "stopped" : "ok",
          backgrounded: false,
          ...result.usage,
        }),
      );
    } catch {
      metrics.push(
        timing.finish({ outcome: "error", errorCode: "generation_failed", backgrounded: false }),
      );
    } finally {
      signal?.removeEventListener("abort", stop);
    }
  }

  return summarize(modelId, metrics);
}

export function summarize(modelId: string, metrics: GenerationMetric[]): BenchmarkSummary {
  const ok = metrics.filter((metric) => metric.outcome === "ok");
  const loadMs = median(ok.map((metric) => metric.loadMs));
  const firstTokenMs = median(ok.map((metric) => metric.firstTokenMs));
  const tokensPerSecond = median(ok.map((metric) => metric.tokensPerSecond));
  return {
    modelId,
    runs: ok.length,
    ...(loadMs === undefined ? {} : { loadMs }),
    ...(firstTokenMs === undefined ? {} : { firstTokenMs }),
    ...(tokensPerSecond === undefined ? {} : { tokensPerSecond }),
    metrics,
  };
}

export function median(values: readonly (number | undefined)[]): number | undefined {
  const sorted = values.filter((value) => value !== undefined).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  if (upper === undefined) return undefined;
  const lower = sorted[middle - 1];
  return sorted.length % 2 || lower === undefined ? upper : (lower + upper) / 2;
}

import { z } from "zod";
import { sha256Hex } from "../chat/sha256";

/**
 * How each answer on this phone performed. The log stays on the device, one file per account under
 * `<documents>/local-ai/metrics/<sha256(accountId)>.json`, and is never sent anywhere.
 */

export const generationOutcomes = ["ok", "stopped", "timeout", "error"] as const;
export type GenerationOutcome = (typeof generationOutcomes)[number];

export const generationMetricSchema = z.object({
  modelId: z.string().min(1),
  /** When the answer started, from the session's clock. */
  startedAt: z.number().nonnegative(),
  /** Time to load the model for this answer; absent when it was already loaded. */
  loadMs: z.number().nonnegative().optional(),
  /** Time from the request to the first piece of text; absent when nothing was written. */
  firstTokenMs: z.number().nonnegative().optional(),
  totalMs: z.number().nonnegative(),
  /** Absent when the runtime does not report token counts. */
  promptTokens: z.number().int().nonnegative().optional(),
  completionTokens: z.number().int().nonnegative().optional(),
  tokensPerSecond: z.number().nonnegative().optional(),
  /** Only present when the runtime reports it; never estimated. */
  peakMemoryBytes: z.number().int().nonnegative().optional(),
  outcome: z.enum(generationOutcomes),
  /** The error code when the outcome is an error. */
  errorCode: z.string().optional(),
  /** The app left the front while the answer was being written. */
  backgrounded: z.boolean(),
});

export type GenerationMetric = z.infer<typeof generationMetricSchema>;
export type RecordGeneration = (metric: GenerationMetric) => void;

/**
 * Times one answer with the given clock. `finish` turns the marks into a metric; tokens per second
 * counts the time after the first token, so prompt reading does not drag it down.
 */
export function startGenerationTimer(now: () => number, modelId: string, loadMs?: number) {
  const startedAt = now();
  let firstAt: number | null = null;
  return {
    token() {
      if (firstAt === null) firstAt = now();
    },
    finish(result: {
      outcome: GenerationOutcome;
      errorCode?: string;
      backgrounded: boolean;
      promptTokens?: number;
      completionTokens?: number;
      peakMemoryBytes?: number;
    }): GenerationMetric {
      const endedAt = now();
      const writingMs = firstAt === null ? 0 : endedAt - firstAt;
      const perSecond =
        result.completionTokens !== undefined && writingMs > 0
          ? (Math.max(result.completionTokens - 1, 0) * 1000) / writingMs
          : undefined;
      return {
        modelId,
        startedAt,
        ...(loadMs === undefined ? {} : { loadMs }),
        ...(firstAt === null ? {} : { firstTokenMs: firstAt - startedAt }),
        totalMs: endedAt - startedAt,
        ...(result.promptTokens === undefined ? {} : { promptTokens: result.promptTokens }),
        ...(result.completionTokens === undefined
          ? {}
          : { completionTokens: result.completionTokens }),
        ...(perSecond === undefined ? {} : { tokensPerSecond: perSecond }),
        ...(result.peakMemoryBytes === undefined
          ? {}
          : { peakMemoryBytes: result.peakMemoryBytes }),
        outcome: result.outcome,
        ...(result.errorCode === undefined ? {} : { errorCode: result.errorCode }),
        backgrounded: result.backgrounded,
      };
    },
  };
}

/** File access under `<documents>/local-ai/`, the same shape the conversation store uses. */
export type MetricsFileIo = {
  read(path: string): Promise<string | null>;
  write(path: string, text: string): Promise<void>;
};

export type MetricsLog = {
  list(): Promise<GenerationMetric[]>;
  record(metric: GenerationMetric): Promise<void>;
};

export const METRICS_KEPT = 50;
export const metricsPath = (accountId: string): string => `metrics/${sha256Hex(accountId)}.json`;

/** The last `kept` answers of one account, oldest first. Unreadable entries are left out. */
export function openMetricsLog(
  io: MetricsFileIo,
  accountId: string,
  kept: number = METRICS_KEPT,
): MetricsLog {
  const path = metricsPath(accountId);
  let writes = Promise.resolve();

  async function list(): Promise<GenerationMetric[]> {
    const text = await io.read(path);
    if (!text) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) => {
      const metric = generationMetricSchema.safeParse(entry);
      return metric.success ? [metric.data] : [];
    });
  }

  return {
    list,
    record(metric) {
      // Answers can finish close together; each write sees the one before it.
      writes = writes.then(async () => {
        const next = [...(await list()), generationMetricSchema.parse(metric)].slice(-kept);
        await io.write(path, JSON.stringify(next));
      });
      return writes;
    },
  };
}

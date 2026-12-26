import { bestEffort } from "@rakazo/logging/best-effort";
import type { Catalog } from "../catalog/catalog-types";
import type { DeviceProfile } from "../device/device-types";
import type { LoadJournal } from "../engine/load-journal";
import type { LocalLoadOptions } from "../runtime/local-model-runtime";
import type { ModelChoice } from "./select-model";

/**
 * The settings a model is loaded with, safest last: every GPU layer, fewer GPU layers, CPU only, then
 * CPU only at the smallest context. When all of them fail, the caller moves to the next smaller model.
 * A GPU load is given a deadline, since a stuck driver never answers.
 */

/** Heaviest first. A setting that crashed rules out every heavier one too. */
export const ATTEMPT_ORDER = ["gpu", "gpu_reduced", "cpu", "cpu_min_context"] as const;
export type AttemptKind = (typeof ATTEMPT_ORDER)[number];

export type InitAttempt = {
  kind: AttemptKind;
  options: LocalLoadOptions;
  /** Null for the CPU, which has no driver to hang on. */
  timeoutMs: number | null;
};

const GPU_INIT_TIMEOUT_MS = { ios: 45_000, android: 25_000 } as const;
/** iOS GPU buffers come out of the same RAM as the weights, so this much is kept back for them. */
const IOS_GPU_RESERVE_BYTES = 1_717_986_918;
/** Phones have about four fast cores; threads beyond them slow answers down. */
const THREADS = 4;

export type PlanOptions = {
  /** Attempt kinds that crashed the app with this model, from the load journal. */
  crashed?: AttemptKind[];
};

/**
 * Fewer GPU layers than the full attempt. On iOS the offload is scaled to the memory left after the
 * GPU reserve, so it is a real step down on a phone that is short of memory.
 */
export function reducedGpuLayers(profile: DeviceProfile, modelBytes: number): number {
  const full = profile.gpu.maxGpuLayers;
  const half = Math.floor(full / 2);
  if (full <= 0 || profile.snapshot.platform !== "ios") return half;
  const free = profile.budget.availableBytes - IOS_GPU_RESERVE_BYTES;
  if (free <= 0 || modelBytes <= 0) return 0;
  return Math.min(half, Math.floor(full * Math.min(1, free / modelBytes)));
}

export function planInitAttempts(
  profile: DeviceProfile,
  choice: Pick<ModelChoice, "model" | "contextSize">,
  policy: Catalog["policy"],
  options: PlanOptions = {},
): InitAttempt[] {
  const load = (gpuLayers: number, contextTokens: number): LocalLoadOptions => ({
    contextTokens,
    gpuLayers,
    threads: THREADS,
    useMmap: true,
  });
  const { contextSize } = choice;
  const attempts: InitAttempt[] = [];

  if (profile.gpu.backend === "gpu" && profile.gpu.maxGpuLayers > 0) {
    const timeoutMs = GPU_INIT_TIMEOUT_MS[profile.snapshot.platform];
    attempts.push({ kind: "gpu", options: load(profile.gpu.maxGpuLayers, contextSize), timeoutMs });
    const reduced = reducedGpuLayers(profile, choice.model.weights.sizeBytes);
    if (reduced > 0) {
      attempts.push({ kind: "gpu_reduced", options: load(reduced, contextSize), timeoutMs });
    }
  }
  attempts.push({ kind: "cpu", options: load(0, contextSize), timeoutMs: null });
  if (contextSize > policy.minContextSize) {
    attempts.push({
      kind: "cpu_min_context",
      options: load(0, policy.minContextSize),
      timeoutMs: null,
    });
  }

  const worstCrash = Math.max(-1, ...(options.crashed ?? []).map((k) => ATTEMPT_ORDER.indexOf(k)));
  return attempts.filter((a) => ATTEMPT_ORDER.indexOf(a.kind) > worstCrash);
}

export type AttemptFailure = { attempt: InitAttempt; message: string; timedOut: boolean };

export class InitChainError extends Error {
  constructor(
    readonly reason: "out_of_memory" | "load_failed" | "no_attempts",
    readonly failures: AttemptFailure[],
  ) {
    super(
      failures.length > 0
        ? failures.map((f) => `${f.attempt.kind}: ${f.message}`).join(" | ")
        : "No load setting is left for this model on this phone",
    );
    this.name = "InitChainError";
  }
}

export type InitChainResult<H> = {
  handle: H;
  attempt: InitAttempt;
  /** Attempts that failed before the one that worked. */
  failures: AttemptFailure[];
};

export type RunInitChainOptions<H> = {
  modelId: string;
  attempts: InitAttempt[];
  /** `signal` aborts when the attempt's deadline passes, so the load can give up and free what arrives. */
  load: (attempt: InitAttempt, signal: AbortSignal) => Promise<H>;
  /** Frees a model that finished loading after its deadline, for a load that resolves anyway. */
  release: (handle: H) => Promise<void>;
  journal: LoadJournal;
  onAttempt?: (attempt: InitAttempt, index: number, total: number) => void;
};

const OUT_OF_MEMORY = /out of memory|\boom\b|alloc|insufficient memory|jetsam/i;

/**
 * Tries each attempt in turn and returns the first that loads. Each attempt is written to the journal
 * before it starts, so if it kills the app the next launch knows which one did.
 */
export async function runInitChain<H>(
  options: RunInitChainOptions<H>,
): Promise<InitChainResult<H>> {
  const { attempts, journal } = options;
  const failures: AttemptFailure[] = [];
  for (const [index, attempt] of attempts.entries()) {
    options.onAttempt?.(attempt, index, attempts.length);
    await journal.begin(options.modelId, attempt.kind);
    try {
      const handle = await loadWithDeadline(attempt, options.load, options.release);
      return { handle, attempt, failures };
    } catch (error) {
      failures.push({
        attempt,
        message: error instanceof Error ? error.message : String(error),
        timedOut: error instanceof LoadTimedOut,
      });
    } finally {
      await journal.finish();
    }
  }
  const reason =
    failures.length === 0
      ? "no_attempts"
      : failures.some((f) => OUT_OF_MEMORY.test(f.message))
        ? "out_of_memory"
        : "load_failed";
  throw new InitChainError(reason, failures);
}

class LoadTimedOut extends Error {
  constructor(ms: number) {
    super(`Load timed out after ${ms} ms`);
    this.name = "LoadTimedOut";
  }
}

async function loadWithDeadline<H>(
  attempt: InitAttempt,
  load: (attempt: InitAttempt, signal: AbortSignal) => Promise<H>,
  release: (handle: H) => Promise<void>,
): Promise<H> {
  const controller = new AbortController();
  const pending = load(attempt, controller.signal);
  const ms = attempt.timeoutMs;
  if (ms === null) return pending;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new LoadTimedOut(ms));
    }, ms);
  });
  try {
    return await Promise.race([pending, deadline]);
  } catch (error) {
    if (error instanceof LoadTimedOut) {
      // A model that arrives after its deadline must not stay in memory beside the next attempt.
      void bestEffort(
        "release a model that loaded after its deadline",
        pending.then((handle) => release(handle)),
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

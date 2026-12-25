/**
 * Where a message is answered. `local` stays on the phone. `cloud` uses the server's models. `hybrid`
 * answers on the phone and sends a message to the cloud only when the user allowed it for that
 * conversation.
 */
export type ExecutionMode = "local" | "cloud" | "hybrid";

export type Complexity = "simple" | "complex";

export type RouteInput = {
  mode: ExecutionMode;
  online: boolean;
  /** A local model is installed and selected. */
  localReady: boolean;
  /** The selected model fits this phone's memory now. */
  fits: boolean;
  complexity: Complexity;
  /** The user allowed this conversation to go to the cloud. */
  cloudConsent: boolean;
};

export type BlockedReason = "offline" | "local_unavailable" | "cloud_not_authorized";

export type Route = { target: "local" | "cloud" } | { blocked: BlockedReason };

export function decideRoute(input: RouteInput): Route {
  const localOk = input.localReady && input.fits;
  switch (input.mode) {
    case "local":
      return localOk ? { target: "local" } : { blocked: "local_unavailable" };
    case "cloud":
      return input.online ? { target: "cloud" } : { blocked: "offline" };
    case "hybrid": {
      const cloudOk = input.cloudConsent && input.online;
      if (localOk && (input.complexity === "simple" || !cloudOk)) return { target: "local" };
      if (cloudOk) return { target: "cloud" };
      if (!input.cloudConsent) return { blocked: "cloud_not_authorized" };
      return { blocked: "offline" };
    }
  }
}

const LONG_MESSAGE_CHARS = 2000;
const CODE_FENCE = /```/;
const HEAVY_TASK =
  /\b(analy[sz]e|architecture|debug|derive|optimi[sz]e|proof|prove|refactor|step[- ]by[- ]step)\b/i;

/** A rough guess at whether a small phone model would struggle; it only matters in hybrid mode. */
export function estimateComplexity(text: string): Complexity {
  return text.length > LONG_MESSAGE_CHARS || CODE_FENCE.test(text) || HEAVY_TASK.test(text)
    ? "complex"
    : "simple";
}

import type { AttemptKind } from "../policy/init-chain";

/**
 * Where one model stands on this phone. Every situation the user can be in is a state with its data,
 * and screens only draw it:
 *
 *   not_installed -> downloading <-> paused -> verifying -> installed -> loading -> ready
 *   any step -> failed, which remembers the state a retry starts from
 */

export type DownloadProgress = {
  receivedBytes: number;
  totalBytes: number;
  /** 0 to 1. */
  fraction: number;
};

/** `interrupted`: a part file was found at launch, left by a download the app did not finish. */
export type PauseReason = "user" | "offline" | "metered" | "interrupted";

export type FailureReason =
  | "storage_full"
  | "download_failed"
  | "checksum_mismatch"
  | "out_of_memory"
  | "load_failed"
  | "file_missing"
  /** The file on disk is not a model the runtime can read. */
  | "invalid_file";

export type LoadedInfo = {
  /** The setting that worked; anything after the first planned one is a fallback. */
  attempt: AttemptKind;
  gpuLayers: number;
  contextTokens: number;
  /** A safer setting than the first planned one was needed. */
  degraded: boolean;
};

export type ModelState =
  | { status: "not_installed" }
  | { status: "downloading"; progress: DownloadProgress }
  | { status: "paused"; progress: DownloadProgress; reason: PauseReason }
  | { status: "verifying" }
  | { status: "installed" }
  | { status: "loading"; attempt?: { index: number; total: number; kind: AttemptKind } }
  | { status: "ready"; info: LoadedInfo }
  | {
      status: "failed";
      reason: FailureReason;
      stage: "download" | "verify" | "load";
      /** Trying again makes sense without the user changing anything first. */
      retryable: boolean;
      resumeTo: "not_installed" | "installed";
      detail?: string;
    };

export type ModelStatus = ModelState["status"];

export type ModelEvent =
  | { type: "FOUND_ON_DISK" }
  | { type: "FOUND_PARTIAL"; receivedBytes: number; totalBytes: number }
  | { type: "DOWNLOAD_STARTED"; receivedBytes: number; totalBytes: number }
  | { type: "DOWNLOAD_PROGRESS"; receivedBytes: number }
  | { type: "DOWNLOAD_PAUSED"; reason: Exclude<PauseReason, "interrupted"> }
  | { type: "DOWNLOAD_RESUMED" }
  | { type: "DOWNLOAD_COMPLETED" }
  | { type: "DOWNLOAD_CANCELLED" }
  | { type: "DOWNLOAD_FAILED"; reason: "storage_full" | "download_failed"; detail?: string }
  | { type: "VERIFY_PASSED" }
  | { type: "VERIFY_FAILED" }
  | { type: "LOAD_STARTED" }
  | { type: "LOAD_ATTEMPT"; index: number; total: number; kind: AttemptKind }
  | { type: "LOAD_SUCCEEDED"; info: LoadedInfo }
  | {
      type: "LOAD_FAILED";
      reason: "out_of_memory" | "load_failed" | "file_missing" | "invalid_file";
      detail?: string;
    }
  | { type: "UNLOADED" }
  | { type: "RETRY" }
  | { type: "REMOVED" };

export const NOT_INSTALLED: ModelState = { status: "not_installed" };
export const INSTALLED: ModelState = { status: "installed" };

export function makeProgress(receivedBytes: number, totalBytes: number): DownloadProgress {
  const received = Math.max(0, Math.min(receivedBytes, totalBytes));
  return {
    receivedBytes: received,
    totalBytes,
    fraction: totalBytes > 0 ? received / totalBytes : 0,
  };
}

/**
 * The next state, or the same object when the event does not apply, so a late or repeated callback
 * from native code can never move a screen somewhere impossible.
 */
export function transition(state: ModelState, event: ModelEvent): ModelState {
  switch (event.type) {
    case "FOUND_ON_DISK":
      return state.status === "not_installed" ? INSTALLED : state;

    case "FOUND_PARTIAL":
      return state.status === "not_installed"
        ? {
            status: "paused",
            progress: makeProgress(event.receivedBytes, event.totalBytes),
            reason: "interrupted",
          }
        : state;

    case "DOWNLOAD_STARTED":
      return state.status === "not_installed"
        ? { status: "downloading", progress: makeProgress(event.receivedBytes, event.totalBytes) }
        : state;

    case "DOWNLOAD_PROGRESS":
      // Progress never moves backwards.
      return state.status === "downloading" && event.receivedBytes >= state.progress.receivedBytes
        ? {
            status: "downloading",
            progress: makeProgress(event.receivedBytes, state.progress.totalBytes),
          }
        : state;

    case "DOWNLOAD_PAUSED":
      return state.status === "downloading"
        ? { status: "paused", progress: state.progress, reason: event.reason }
        : state;

    case "DOWNLOAD_RESUMED":
      return state.status === "paused"
        ? { status: "downloading", progress: state.progress }
        : state;

    case "DOWNLOAD_COMPLETED":
      return state.status === "downloading" ? { status: "verifying" } : state;

    case "DOWNLOAD_CANCELLED":
      return state.status === "downloading" || state.status === "paused" ? NOT_INSTALLED : state;

    case "DOWNLOAD_FAILED":
      return state.status === "downloading" ||
        state.status === "paused" ||
        state.status === "verifying"
        ? {
            status: "failed",
            reason: event.reason,
            stage: "download",
            // Storage needs the user to free space first.
            retryable: event.reason !== "storage_full",
            resumeTo: "not_installed",
            detail: event.detail,
          }
        : state;

    case "VERIFY_PASSED":
      return state.status === "verifying" ? INSTALLED : state;

    case "VERIFY_FAILED":
      return state.status === "verifying"
        ? {
            status: "failed",
            reason: "checksum_mismatch",
            stage: "verify",
            retryable: true,
            resumeTo: "not_installed",
          }
        : state;

    case "LOAD_STARTED":
      return state.status === "installed" ? { status: "loading" } : state;

    case "LOAD_ATTEMPT":
      return state.status === "loading"
        ? {
            status: "loading",
            attempt: { index: event.index, total: event.total, kind: event.kind },
          }
        : state;

    case "LOAD_SUCCEEDED":
      return state.status === "loading" ? { status: "ready", info: event.info } : state;

    case "LOAD_FAILED":
      return state.status === "loading" || state.status === "installed"
        ? {
            status: "failed",
            reason: event.reason,
            stage: "load",
            retryable: !needsDownload(event.reason),
            // A missing or unreadable file has to be downloaded again.
            resumeTo: needsDownload(event.reason) ? "not_installed" : "installed",
            detail: event.detail,
          }
        : state;

    case "UNLOADED":
      return state.status === "ready" || state.status === "loading" ? INSTALLED : state;

    case "RETRY":
      return state.status === "failed"
        ? state.resumeTo === "installed"
          ? INSTALLED
          : NOT_INSTALLED
        : state;

    case "REMOVED":
      // A model in use is unloaded first, and one downloading is cancelled.
      return state.status === "installed" || state.status === "failed" || state.status === "paused"
        ? NOT_INSTALLED
        : state;
  }
}

const needsDownload = (reason: FailureReason): boolean =>
  reason === "file_missing" || reason === "invalid_file";

/** The model's verified weights are on the phone. */
export const isInstalled = (state: ModelState): boolean =>
  state.status === "installed" ||
  state.status === "loading" ||
  state.status === "ready" ||
  (state.status === "failed" && state.resumeTo === "installed");

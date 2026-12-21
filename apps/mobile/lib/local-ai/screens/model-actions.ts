import type { ModelState } from "../engine/model-state";
import type { ModelFit } from "../policy/model-list";

/**
 * What tapping a model in "On this phone" offers, from its state alone. The screen draws these as
 * native choices; it never decides which apply.
 */
export type ModelAction =
  | "download"
  | "pause"
  | "resume"
  | "cancel_download"
  | "load"
  | "unload"
  | "remove";

export function modelActions(state: ModelState, fit: ModelFit["level"]): ModelAction[] {
  switch (state.status) {
    case "not_installed":
      // A model too large for this phone's measured memory is listed, but not offered.
      return fit === "too_large" ? [] : ["download"];
    case "downloading":
      return ["pause", "cancel_download"];
    case "paused":
      return ["resume", "cancel_download"];
    case "installed":
      return ["load", "remove"];
    case "ready":
      return ["unload", "remove"];
    case "failed":
      // Removing clears what a failed download left behind, or the file a load could not use.
      if (state.resumeTo === "installed") return ["load", "remove"];
      return fit === "too_large" ? ["remove"] : ["download", "remove"];
    case "verifying":
    case "loading":
      return [];
  }
}

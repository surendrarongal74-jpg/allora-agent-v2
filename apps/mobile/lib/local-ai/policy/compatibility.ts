import { getClass } from "../catalog/catalog-lookup";
import type { Catalog, CatalogModel } from "../catalog/catalog-types";
import type { DeviceClass, DeviceProfile } from "../device/device-types";
import { DEVICE_CLASSES } from "../device/device-types";
import type { SpeedRecord } from "./calibration";
import type { ModelChoice } from "./select-model";
import { bestChoiceFor } from "./select-model";

/**
 * How well a model runs on this phone, for the model store, worked out from the same measured memory
 * budget as the automatic pick (never from the RAM printed on the box) and, once the model has answered on
 * this phone, from its measured speed.
 *
 * Adapted from AntiChat's `src/antichat/engine/models/policy/storeFit.ts`
 * (https://github.com/fjenn/antichat-publik, MIT, Copyright (c) 2024 Asghar Ghorbani and
 * Copyright (c) 2026 Finn Jennen). AntiChat has three levels (`great`, `ok`, `too_large`); ALLORA splits
 * `ok` by AntiChat's own two reasons and adds the measured-speed floor:
 *
 * - `runs_great`: loads with a full chat memory and is sized for this class or a smaller one.
 * - `runs_well`: loads, sized for this phone, but only with a shorter chat memory.
 * - `may_run_slowly`: loads, but is sized for a bigger phone, or was measured here under the speed floor.
 * - `not_compatible`: does not load within the measured budget.
 */
export type CompatibilityLevel = "runs_great" | "runs_well" | "may_run_slowly" | "not_compatible";

export const COMPATIBILITY_LABELS: Record<CompatibilityLevel, string> = {
  runs_great: "Runs Great",
  runs_well: "Runs Well",
  may_run_slowly: "May Run Slowly",
  not_compatible: "Not Compatible",
};

export type Compatibility = {
  level: CompatibilityLevel;
  /** What decided it, so a details sheet can say why. */
  basis: "memory" | "shorter_context" | "sized_for_bigger_phone" | "measured_speed";
  /** For `not_compatible`: the marketed memory of a phone that runs it. */
  needsRamGb?: number;
  /** For a model measured on this phone. */
  tokensPerSecond?: number;
};

const index = (cls: DeviceClass) => DEVICE_CLASSES.indexOf(cls);

/** The smallest class above `from` (or at `atLeast`) a model would need, as marketed RAM. */
function neededRam(catalog: Catalog, from: DeviceClass, atLeast: DeviceClass): number {
  const next = Math.min(Math.max(index(atLeast), index(from) + 1), DEVICE_CLASSES.length - 1);
  return getClass(catalog, DEVICE_CLASSES[next] ?? from).marketedRamGb;
}

export function modelCompatibility(
  model: CatalogModel,
  profile: DeviceProfile,
  catalog: Catalog,
  speed?: SpeedRecord,
  /** The way the engine would load it; worked out when not given. */
  choice: ModelChoice | null = bestChoiceFor(model, profile, catalog),
): Compatibility {
  if (!choice?.fit.fits) {
    return {
      level: "not_compatible",
      basis: "memory",
      needsRamGb: neededRam(catalog, profile.deviceClass, model.tier),
    };
  }
  if (speed && speed.tokensPerSecond < catalog.policy.speedFloorTokPerSec) {
    return {
      level: "may_run_slowly",
      basis: "measured_speed",
      tokensPerSecond: speed.tokensPerSecond,
    };
  }
  const measured = speed ? { tokensPerSecond: speed.tokensPerSecond } : {};
  const cls = getClass(catalog, profile.deviceClass);
  const fullContext = choice.contextSize >= Math.min(model.context.default, cls.contextSize);
  const sizedForThisPhone = index(model.tier) <= index(profile.deviceClass);
  if (!sizedForThisPhone && !speed) {
    // AntiChat: "sized for a bigger phone and will be slower". A measured speed above the floor overrides it.
    return { level: "may_run_slowly", basis: "sized_for_bigger_phone" };
  }
  if (!fullContext) return { level: "runs_well", basis: "shorter_context", ...measured };
  return { level: "runs_great", basis: speed ? "measured_speed" : "memory", ...measured };
}

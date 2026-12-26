import type { ChipRules } from "./chip-tier";
import { chipTierFor } from "./chip-tier";
import type { DevicePolicy } from "./device-policy";
import { devicePolicy } from "./device-policy";
import type {
  DeviceClass,
  DeviceProfile,
  DeviceSnapshot,
  GpuHint,
  MemoryBudget,
} from "./device-types";
import { DEVICE_CLASSES } from "./device-types";
import { computeMemoryBudget } from "./memory-budget";

const classIndex = (id: DeviceClass) => DEVICE_CLASSES.indexOf(id);

export const lowerClass = (a: DeviceClass, b: DeviceClass): DeviceClass =>
  classIndex(a) <= classIndex(b) ? a : b;

/** The highest class whose memory needs the measured budget meets. The RAM on the box plays no part. */
export function memoryClassFor(budget: MemoryBudget, policy: DevicePolicy): DeviceClass {
  let best: DeviceClass = "A";
  for (const { id, requires } of policy.classes) {
    const meets =
      budget.platform === "ios"
        ? budget.weightsPoolBytes >= requires.ios.weightsPoolBytes &&
          budget.dirtyPoolBytes >= requires.ios.dirtyPoolBytes
        : budget.weightsPoolBytes >= requires.android.poolBytes;
    if (meets && classIndex(id) > classIndex(best)) best = id;
  }
  return best;
}

/**
 * Whether to try the GPU first. iOS uses it from version 18. Android stays on the CPU: on a real
 * Snapdragon phone the mobile GPU backend aborted the app in native code, which cannot be caught or
 * retried, so it stays off until it is proven on real phones.
 */
export function gpuHintFor(snapshot: DeviceSnapshot, policy: DevicePolicy): GpuHint {
  if (snapshot.isEmulator) return { backend: "cpu", reason: "emulator", maxGpuLayers: 0 };
  if (snapshot.platform === "android") {
    return { backend: "cpu", reason: "not_supported", maxGpuLayers: 0 };
  }
  const major = Number.parseInt(snapshot.osVersion, 10);
  return Number.isFinite(major) && major >= policy.iosGpuMinMajor
    ? { backend: "gpu", maxGpuLayers: 99 }
    : { backend: "cpu", reason: "os_too_old", maxGpuLayers: 0 };
}

/** Two independent limits, memory and chip; the phone gets the lower class. */
export function classifyDevice(
  snapshot: DeviceSnapshot,
  policy: DevicePolicy = devicePolicy,
  chipRules?: ChipRules,
): DeviceProfile {
  const budget = computeMemoryBudget(snapshot, policy);
  const memoryClass = memoryClassFor(budget, policy);
  const chipTier = chipTierFor(snapshot, chipRules);
  const chipClass = policy.chipTierCap[chipTier];
  return {
    snapshot,
    deviceClass: lowerClass(memoryClass, chipClass),
    memoryClass,
    chipClass,
    chipTier,
    budget,
    gpu: gpuHintFor(snapshot, policy),
  };
}

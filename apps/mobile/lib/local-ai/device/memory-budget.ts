import type { DevicePolicy } from "./device-policy";
import { stepValue } from "./device-policy";
import type { DeviceSnapshot, MemoryBudget } from "./device-types";

/**
 * Turns the memory reading into a budget for a model.
 *
 * iOS: `os_proc_available_memory()` is the real distance to the app's memory limit, so it is trusted as
 * read. Memory-mapped weights do not count against that limit but still need physical RAM, hence two
 * pools: weights against a share of RAM, KV cache and buffers against a share of what is available. Only
 * a missing or zero reading (the Simulator) falls back to a floor by RAM size.
 *
 * Android: `availMem` ignores memory the OS would reclaim from cached apps, so a flagship read right after
 * boot can report 2 GB. The reading is floored with a share of total RAM, less the OS reserve.
 */
export function computeMemoryBudget(snapshot: DeviceSnapshot, policy: DevicePolicy): MemoryBudget {
  const total = Math.max(0, snapshot.totalRamBytes);
  const reading = snapshot.availableBytes;
  const measured = reading !== undefined && Number.isFinite(reading) && reading > 0 ? reading : 0;

  if (snapshot.platform === "ios") {
    const useFloor = measured === 0;
    const available = useFloor
      ? Math.min(stepValue(policy.ios.availableFloor, total, "bytes"), total)
      : measured;
    return {
      platform: "ios",
      weightsPoolBytes: total * policy.ios.weightsFractionOfRam,
      dirtyPoolBytes: available * policy.ios.dirtyFractionOfAvailable,
      shared: false,
      availableBytes: available,
      source: useFloor ? "floor" : "measured",
      measuredAvailableBytes: measured,
    };
  }

  const floor = androidFloorBytes(total, policy);
  const useFloor = measured < floor;
  // A reading above physical RAM is a broken reading.
  const pool = useFloor ? floor : Math.min(measured, total);
  return {
    platform: "android",
    weightsPoolBytes: pool,
    dirtyPoolBytes: pool,
    shared: true,
    availableBytes: pool,
    source: useFloor ? "floor" : "measured",
    measuredAvailableBytes: measured,
  };
}

/** The smaller of a share of total RAM and total RAM less the OS reserve, never negative. */
export function androidFloorBytes(totalRamBytes: number, policy: DevicePolicy): number {
  const fraction = stepValue(policy.android.budgetFractions, totalRamBytes, "fraction");
  return Math.max(
    0,
    Math.min(totalRamBytes * fraction, totalRamBytes - policy.android.reserveBytes),
  );
}

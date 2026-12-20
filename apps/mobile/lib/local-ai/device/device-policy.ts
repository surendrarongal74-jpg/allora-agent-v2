import type { ChipTier, DeviceClass } from "./device-types";

type RamStep<K extends string> = { maxRamBytes: number | null } & Record<K, number>;

/**
 * The numbers that turn a memory reading into a device class. Taken from AntiChat's measured
 * catalogue policy (see NOTICE), which was tuned on real phones; change them only with new measurements.
 */
export type DevicePolicy = {
  ios: {
    weightsFractionOfRam: number;
    dirtyFractionOfAvailable: number;
    /** Assumed available memory when the reading is missing or zero. */
    availableFloor: RamStep<"bytes">[];
  };
  android: {
    /** Memory the OS keeps for itself, never counted towards a model. */
    reserveBytes: number;
    budgetFractions: RamStep<"fraction">[];
  };
  /** Highest class each chip tier may reach, so a slow chip with plenty of RAM is not given a model it runs at two tokens a second. */
  chipTierCap: Record<ChipTier, DeviceClass>;
  /** Memory each class needs, smallest class first. Class A needs nothing, so every phone has a class. */
  classes: {
    id: DeviceClass;
    requires: {
      ios: { weightsPoolBytes: number; dirtyPoolBytes: number };
      android: { poolBytes: number };
    };
  }[];
  /** iOS major version from which the GPU is used. */
  iosGpuMinMajor: number;
};

export const devicePolicy: DevicePolicy = {
  ios: {
    weightsFractionOfRam: 0.55,
    dirtyFractionOfAvailable: 0.5,
    availableFloor: [
      { maxRamBytes: 4_831_838_208, bytes: 1_400_000_000 },
      { maxRamBytes: 9_126_805_504, bytes: 3_000_000_000 },
      { maxRamBytes: null, bytes: 3_300_000_000 },
    ],
  },
  android: {
    reserveBytes: 1_572_864_000,
    budgetFractions: [
      { maxRamBytes: 4_294_967_296, fraction: 0.5 },
      { maxRamBytes: 8_589_934_592, fraction: 0.6 },
      { maxRamBytes: null, fraction: 0.7 },
    ],
  },
  chipTierCap: { low: "A", mid: "B", high: "C", flagship: "E" },
  classes: [
    {
      id: "A",
      requires: { ios: { weightsPoolBytes: 0, dirtyPoolBytes: 0 }, android: { poolBytes: 0 } },
    },
    {
      id: "B",
      requires: {
        ios: { weightsPoolBytes: 3_000_000_000, dirtyPoolBytes: 900_000_000 },
        android: { poolBytes: 3_000_000_000 },
      },
    },
    {
      id: "C",
      requires: {
        ios: { weightsPoolBytes: 4_000_000_000, dirtyPoolBytes: 1_200_000_000 },
        android: { poolBytes: 4_400_000_000 },
      },
    },
    {
      id: "D",
      requires: {
        ios: { weightsPoolBytes: 6_000_000_000, dirtyPoolBytes: 1_500_000_000 },
        android: { poolBytes: 7_000_000_000 },
      },
    },
    {
      id: "E",
      requires: {
        ios: { weightsPoolBytes: 8_199_999_999, dirtyPoolBytes: 3_500_000_000 },
        android: { poolBytes: 9_500_000_000 },
      },
    },
  ],
  iosGpuMinMajor: 18,
};

/** The value of the first step whose bound is at or above `ramBytes`, or of the last step. */
export function stepValue<K extends string>(steps: RamStep<K>[], ramBytes: number, key: K): number {
  const step =
    steps.find((s) => s.maxRamBytes === null || ramBytes <= s.maxRamBytes) ?? steps.at(-1);
  if (!step) throw new Error("A RAM step table needs at least one step");
  return step[key];
}

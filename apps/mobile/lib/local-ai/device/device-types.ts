export type DevicePlatform = "ios" | "android";

/** Device classes, smallest to largest: roughly 4, 6, 8, 12 and 16 GB phones. */
export const DEVICE_CLASSES = ["A", "B", "C", "D", "E"] as const;
export type DeviceClass = (typeof DEVICE_CLASSES)[number];

/** How fast the chip is, before memory is considered. */
export type ChipTier = "low" | "mid" | "high" | "flagship";

/** Everything read from the phone, once. Plain data, so tests can describe a phone by hand. All sizes are bytes. */
export type DeviceSnapshot = {
  platform: DevicePlatform;
  /** "26.6.2" on iOS, the release ("16") on Android. */
  osVersion: string;
  /** Physical RAM as the OS reports it: a "12 GB" phone reports about 11.2 GiB. */
  totalRamBytes: number;
  /**
   * Memory the OS says this app may still use: `os_proc_available_memory()` on iOS,
   * `MemoryInfo.availMem` on Android. Undefined or 0 when the read failed, and always 0 on the iOS Simulator.
   */
  availableBytes?: number;
  freeStorageBytes?: number;
  /** iOS `hw.machine`, such as "iPhone18,1". */
  machine?: string;
  /** Android `Build.SOC_MODEL`, such as "SM8650". */
  socModel?: string;
  /** Android `Build.HARDWARE`. */
  hardware?: string;
  cpuFeatures?: string[];
  maxFreqMhz?: number;
  isEmulator?: boolean;
};

/** How much memory a model may use, and how that was decided. */
export type MemoryBudget = {
  platform: DevicePlatform;
  /** iOS: memory-mapped weights the phone can hold. Android: the one pool weights and working memory share. */
  weightsPoolBytes: number;
  /** iOS: KV cache and buffers, which count against the app's memory limit. Android: the same pool as the weights. */
  dirtyPoolBytes: number;
  /** True on Android, where both kinds of memory come out of one pool. */
  shared: boolean;
  /** The available-memory figure the pools were derived from. */
  availableBytes: number;
  /** `measured`: the OS reading was used. `floor`: it was missing or too low to trust. */
  source: "measured" | "floor";
  /** The raw OS reading, kept for diagnostics. */
  measuredAvailableBytes: number;
};

export type GpuHint =
  | { backend: "gpu"; maxGpuLayers: number }
  | { backend: "cpu"; reason: "emulator" | "os_too_old" | "not_supported"; maxGpuLayers: 0 };

export type DeviceProfile = {
  snapshot: DeviceSnapshot;
  /** The lower of `memoryClass` and `chipClass`: the class models are chosen for. */
  deviceClass: DeviceClass;
  /** The class the measured memory alone would allow. */
  memoryClass: DeviceClass;
  /** The class the chip allows. */
  chipClass: DeviceClass;
  chipTier: ChipTier;
  budget: MemoryBudget;
  gpu: GpuHint;
};

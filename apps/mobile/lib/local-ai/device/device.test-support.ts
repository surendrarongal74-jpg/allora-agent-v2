import type { DeviceSnapshot } from "./device-types";

export const GiB = 1024 ** 3;
export const GB = 1000 ** 3;
export const MB = 1024 * 1024;

export const ios = (
  ramGiB: number,
  availableGb: number | undefined,
  machine = "iPhone18,1",
  extra: Partial<DeviceSnapshot> = {},
): DeviceSnapshot => ({
  platform: "ios",
  osVersion: "26.6",
  totalRamBytes: ramGiB * GiB,
  availableBytes: availableGb === undefined ? undefined : availableGb * GB,
  machine,
  ...extra,
});

export const android = (
  ramGiB: number,
  availableGb: number | undefined,
  socModel = "SM8750",
  extra: Partial<DeviceSnapshot> = {},
): DeviceSnapshot => ({
  platform: "android",
  osVersion: "16",
  totalRamBytes: ramGiB * GiB,
  availableBytes: availableGb === undefined ? undefined : availableGb * GB,
  socModel,
  cpuFeatures: ["asimddp", "i8mm", "dotprod"],
  ...extra,
});

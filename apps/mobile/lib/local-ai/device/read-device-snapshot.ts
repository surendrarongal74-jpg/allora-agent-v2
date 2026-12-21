import { requireOptionalNativeModule } from "expo-modules-core";
import type { DeviceSnapshot } from "./device-types";

/** What the app's hardware module reports. Each field is left out when the phone would not say. */
type NativeHardwareReading = {
  platform: "ios" | "android";
  osVersion: string;
  totalRamBytes?: number;
  availableBytes?: number;
  freeStorageBytes?: number;
  machine?: string;
  socModel?: string;
  hardware?: string;
  cpuFeatures?: string[];
  maxFreqMhz?: number;
  isEmulator?: boolean;
};

type NativeHardwareInfo = { read(): Promise<NativeHardwareReading> };

const HARDWARE_MODULE = "RakazoHardwareInfo";

/** Whether this build can run local models at all. Cheap and synchronous, for showing the entry point. */
export function canRunLocalModels(): boolean {
  return requireOptionalNativeModule(HARDWARE_MODULE) !== null;
}

/** Used when the RAM read fails. It is below every class's needs, so the phone gets the smallest class. */
const RAM_FLOOR_BYTES = 1024 ** 3;

/**
 * Reads the phone once. A missing value lowers the class instead of failing the read. Resolves null
 * where the hardware module is not built in (web, Expo Go), where local AI cannot run anyway.
 */
export async function readDeviceSnapshot(
  native = requireOptionalNativeModule<NativeHardwareInfo>(HARDWARE_MODULE),
): Promise<DeviceSnapshot | null> {
  if (!native) return null;
  const reading = await native.read();
  const totalRamBytes = positive(reading.totalRamBytes) ?? RAM_FLOOR_BYTES;
  return {
    platform: reading.platform,
    osVersion: reading.osVersion,
    totalRamBytes,
    availableBytes: positive(reading.availableBytes),
    freeStorageBytes: positive(reading.freeStorageBytes),
    machine: reading.machine,
    socModel: reading.socModel,
    hardware: reading.hardware,
    cpuFeatures: withDotprod(reading.cpuFeatures),
    maxFreqMhz: positive(reading.maxFreqMhz),
    isEmulator: reading.isEmulator,
  };
}

const positive = (value: number | undefined) =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;

/** `/proc/cpuinfo` names the dot-product feature "asimddp"; the chip tables use its architectural name. */
const withDotprod = (features: string[] | undefined) =>
  features?.includes("asimddp") && !features.includes("dotprod")
    ? [...features, "dotprod"]
    : features;

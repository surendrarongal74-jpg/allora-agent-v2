import androidRules from "./chip-rules.android.json";
import iosRules from "./chip-rules.ios.json";
import type { ChipTier, DevicePlatform, DeviceSnapshot } from "./device-types";

type ChipClass = string;

/** Tables that map a chip to a class, then a RAM band and that class to a tier. Bundled from PocketPal AI (see NOTICE). */
export type ChipRules = {
  ramBands: { id: string; maxBytes: number | null }[];
  tierMatrix: { ramBand: string; socClass: ChipClass; tier: string }[];
  deviceIdToChip?: Record<string, string>;
  chipToClass?: Record<string, ChipClass>;
  deviceFamilyFallback?: {
    match: { idPrefix?: string; idMajorMin?: number; minRamBytes?: number };
    class: ChipClass;
  }[];
  socModelToClass?: Record<string, ChipClass>;
  hardwareToClass?: Record<string, ChipClass>;
  cpuHeuristic?: {
    match: { featuresAny?: string[]; featuresAll?: string[]; maxFreqMhzMin?: number };
    class: ChipClass;
  }[];
};

export const bundledChipRules: Record<DevicePlatform, ChipRules> = {
  ios: iosRules,
  android: androidRules,
};

const CHIP_TIERS: readonly string[] = ["low", "mid", "high", "flagship"] satisfies ChipTier[];
const isChipTier = (value: string): value is ChipTier => CHIP_TIERS.includes(value);

/** The chip's tier. A phone the tables do not know gets the lowest tier, so it always has one. */
export function chipTierFor(
  snapshot: DeviceSnapshot,
  rules: ChipRules = bundledChipRules[snapshot.platform],
): ChipTier {
  const chipClass =
    snapshot.platform === "ios" ? iosChipClass(snapshot, rules) : androidChipClass(snapshot, rules);
  const band = rules.ramBands.find(
    (b) => b.maxBytes === null || snapshot.totalRamBytes <= b.maxBytes,
  );
  if (chipClass === null || !band) return "low";
  const tier = rules.tierMatrix.find(
    (entry) => entry.ramBand === band.id && entry.socClass === chipClass,
  )?.tier;
  return tier !== undefined && isChipTier(tier) ? tier : "low";
}

function iosChipClass(snapshot: DeviceSnapshot, rules: ChipRules): ChipClass | null {
  const { machine, totalRamBytes } = snapshot;
  const chip = machine ? rules.deviceIdToChip?.[machine] : undefined;
  const known = chip ? rules.chipToClass?.[chip] : undefined;
  if (known) return known;
  // A model newer than the tables: judge it by its family and generation ("iPhone19,1").
  const [, prefix, major] = machine?.match(/^([A-Za-z]+)(\d+),/) ?? [];
  for (const rule of rules.deviceFamilyFallback ?? []) {
    const { idPrefix, idMajorMin, minRamBytes } = rule.match;
    if (idPrefix !== undefined && idPrefix !== prefix) continue;
    if (idMajorMin !== undefined && (major === undefined || Number(major) < idMajorMin)) continue;
    if (minRamBytes !== undefined && totalRamBytes < minRamBytes) continue;
    return rule.class;
  }
  return null;
}

function androidChipClass(snapshot: DeviceSnapshot, rules: ChipRules): ChipClass | null {
  const { socModel, hardware, maxFreqMhz } = snapshot;
  if (socModel) {
    // MediaTek reports a vendor suffix ("MT6769V/CZ"); the tables key the base model.
    const known =
      rules.socModelToClass?.[socModel] ??
      rules.socModelToClass?.[socModel.replace(/V\/[A-Z0-9]+$/i, "")];
    if (known) return known;
  }
  const byHardware = hardware ? rules.hardwareToClass?.[hardware] : undefined;
  if (byHardware) return byHardware;
  const features = snapshot.cpuFeatures ?? [];
  for (const rule of rules.cpuHeuristic ?? []) {
    const { featuresAny, featuresAll, maxFreqMhzMin } = rule.match;
    if (featuresAny && !featuresAny.some((f) => features.includes(f))) continue;
    if (featuresAll && !featuresAll.every((f) => features.includes(f))) continue;
    if (maxFreqMhzMin !== undefined && (maxFreqMhz === undefined || maxFreqMhz < maxFreqMhzMin)) {
      continue;
    }
    return rule.class;
  }
  return null;
}

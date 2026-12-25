import { getClass, getModel, isRevoked } from "../catalog/catalog-lookup";
import type { Catalog, CatalogModel } from "../catalog/catalog-types";
import type { DeviceClass, DeviceProfile } from "../device/device-types";
import type { FitResult } from "./model-fit";
import { fitModel } from "./model-fit";

/**
 * Which model this phone gets. Start at the class default and walk down the ladder until a model fits
 * the measured budget, trying the class context first and then halving it down to the preferred floor.
 * The answer is never empty: when nothing fits, the smallest model at the smallest context comes back
 * marked `last_resort`, so local chat still has something to try.
 */

/**
 * Why a model must not be picked automatically again on this phone. `storage` is only ever set for one
 * plan, while looking for a model that fits the free space; it is never persisted.
 */
export type DemotionReason = "too_slow" | "low_memory" | "load_failed" | "crashed" | "storage";

/** What this phone has taught the engine; it persists this between launches. */
export type SelectionHistory = { demoted?: Partial<Record<string, DemotionReason>> };

export type SkippedModel = { modelId: string; why: "revoked" | "memory" | DemotionReason };

export type ModelChoice = {
  model: CatalogModel;
  contextSize: number;
  fit: FitResult;
};

export type Selection = ModelChoice & {
  deviceClass: DeviceClass;
  reason: "class_default" | "upgraded" | "stepped_down" | "last_resort";
  /** Larger models passed over, in order, with the cause. */
  skipped: SkippedModel[];
  /** A better model the phone can also run, offered as an optional download. */
  upgradeOffer?: ModelChoice;
};

/** Context sizes to try, largest first, halving down to the floor. */
export function contextCandidates(start: number, floor: number): number[] {
  const sizes: number[] = [];
  for (let size = start; size >= floor; size = Math.floor(size / 2)) sizes.push(size);
  return sizes.length > 0 ? sizes : [start];
}

/** The largest context `model` fits with on this phone, or null. `strict` allows only the class context. */
export function bestChoiceFor(
  model: CatalogModel,
  profile: DeviceProfile,
  catalog: Catalog,
  strict = false,
): ModelChoice | null {
  const start = Math.min(getClass(catalog, profile.deviceClass).contextSize, model.context.max);
  const contexts = strict
    ? [start]
    : contextCandidates(start, Math.min(catalog.policy.preferredMinContextSize, start));
  for (const contextSize of contexts) {
    const fit = fitModel(model, contextSize, profile.budget, catalog.policy);
    if (fit.fits) return { model, contextSize, fit };
  }
  return null;
}

/** The next smaller default after `modelId`; an alternative steps to the largest default smaller than it. */
export function stepDown(catalog: Catalog, modelId: string): string | null {
  const index = catalog.ladder.indexOf(modelId);
  if (index >= 0) return catalog.ladder[index + 1] ?? null;
  const size = getModel(catalog, modelId).weights.sizeBytes;
  return catalog.ladder.find((id) => getModel(catalog, id).weights.sizeBytes < size) ?? null;
}

export function selectModel(
  profile: DeviceProfile,
  catalog: Catalog,
  history: SelectionHistory = {},
): Selection {
  const cls = getClass(catalog, profile.deviceClass);
  const skipped: SkippedModel[] = [];
  let lastUsable: CatalogModel | null = null;

  for (const id of catalog.ladder.slice(catalog.ladder.indexOf(cls.defaultModel))) {
    const model = getModel(catalog, id);
    if (isRevoked(catalog, model)) {
      skipped.push({ modelId: id, why: "revoked" });
      continue;
    }
    lastUsable = model;
    const demotion = history.demoted?.[id];
    if (demotion) {
      skipped.push({ modelId: id, why: demotion });
      continue;
    }
    const choice = bestChoiceFor(model, profile, catalog);
    if (!choice) {
      skipped.push({ modelId: id, why: "memory" });
      continue;
    }
    const base = { deviceClass: profile.deviceClass, skipped };
    if (id !== cls.defaultModel) return { ...choice, ...base, reason: "stepped_down" };
    const upgrade = upgradeFor(profile, catalog, history);
    if (upgrade?.auto) return { ...upgrade.choice, ...base, reason: "upgraded" };
    return { ...choice, ...base, reason: "class_default", upgradeOffer: upgrade?.choice };
  }

  const model = lastUsable ?? getModel(catalog, catalog.ladder.at(-1) ?? cls.defaultModel);
  const contextSize = catalog.policy.minContextSize;
  return {
    model,
    contextSize,
    fit: fitModel(model, contextSize, profile.budget, catalog.policy),
    deviceClass: profile.deviceClass,
    reason: "last_resort",
    skipped: skipped.filter((s) => s.modelId !== model.id),
  };
}

function upgradeFor(
  profile: DeviceProfile,
  catalog: Catalog,
  history: SelectionHistory,
): { choice: ModelChoice; auto: boolean } | null {
  const upgrade = getClass(catalog, profile.deviceClass).upgrade;
  if (!upgrade) return null;
  const model = getModel(catalog, upgrade.modelId);
  if (isRevoked(catalog, model) || history.demoted?.[model.id]) return null;
  const floor = upgrade.minMeasuredAvailableBytes?.[profile.budget.platform];
  // The extra floor is about what the phone really has, so an assumed reading does not qualify.
  if (
    floor !== undefined &&
    (profile.budget.source !== "measured" || profile.budget.availableBytes < floor)
  ) {
    return null;
  }
  // An upgrade must not cost context: it has to fit as the class default would.
  const choice = bestChoiceFor(model, profile, catalog, true);
  return choice ? { choice, auto: upgrade.mode === "auto" } : null;
}

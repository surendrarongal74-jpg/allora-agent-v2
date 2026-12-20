import { getClass, isRevoked } from "../catalog/catalog-lookup";
import type { Catalog, CatalogModel } from "../catalog/catalog-types";
import type { DeviceClass, DeviceProfile } from "../device/device-types";
import { DEVICE_CLASSES } from "../device/device-types";
import type { ModelChoice, Selection } from "./select-model";
import { bestChoiceFor } from "./select-model";

/**
 * How well a model runs on this phone, for the "On this phone" list. Worked out from the same measured
 * budget as the automatic pick, never from the RAM on the box.
 *
 * - `runs_well`: loads with its full context and is sized for this class or a smaller one.
 * - `runs`: loads, but only with a shorter context, or is sized for a bigger phone and will be slower.
 * - `too_large`: does not fit the budget; `needsRamGb` names a phone size that runs it.
 */
export type ModelFit =
  | { level: "runs_well" | "runs"; choice: ModelChoice }
  | { level: "too_large"; needsRamGb: number };

export type ModelListRow = { model: CatalogModel; recommended: boolean; fit: ModelFit };

const classIndex = (id: DeviceClass) => DEVICE_CLASSES.indexOf(id);
const levelOrder: Record<ModelFit["level"], number> = { runs_well: 0, runs: 1, too_large: 2 };

export function modelFitFor(
  model: CatalogModel,
  profile: DeviceProfile,
  catalog: Catalog,
): ModelFit {
  const choice = bestChoiceFor(model, profile, catalog);
  if (!choice) {
    const next = Math.min(
      Math.max(classIndex(model.tier), classIndex(profile.deviceClass) + 1),
      DEVICE_CLASSES.length - 1,
    );
    const cls = DEVICE_CLASSES[next] ?? profile.deviceClass;
    return { level: "too_large", needsRamGb: getClass(catalog, cls).marketedRamGb };
  }
  const fullContext =
    choice.contextSize >=
    Math.min(model.context.default, getClass(catalog, profile.deviceClass).contextSize);
  const sizedForThisPhone = classIndex(model.tier) <= classIndex(profile.deviceClass);
  return { level: fullContext && sizedForThisPhone ? "runs_well" : "runs", choice };
}

/** Every model that may be offered: the recommended one first, then by fit, then smallest first. */
export function listModels(
  profile: DeviceProfile,
  catalog: Catalog,
  selection: Selection,
): ModelListRow[] {
  return catalog.models
    .filter((model) => !isRevoked(catalog, model))
    .map((model) => ({
      model,
      recommended: model.id === selection.model.id,
      fit: modelFitFor(model, profile, catalog),
    }))
    .sort(
      (a, b) =>
        Number(b.recommended) - Number(a.recommended) ||
        levelOrder[a.fit.level] - levelOrder[b.fit.level] ||
        a.model.weights.sizeBytes - b.model.weights.sizeBytes,
    );
}

import { DEVICE_CLASSES } from "../device/device-types";
import type { Catalog } from "./catalog-types";
import { catalogSchema } from "./catalog-types";

export class CatalogError extends Error {
  override name = "CatalogError";
}

/**
 * Reads a catalogue and checks what the schema cannot: that every id it refers to exists, so selection
 * never meets a dangling reference.
 */
export function parseCatalog(input: unknown): Catalog {
  const result = catalogSchema.safeParse(input);
  if (!result.success) {
    throw new CatalogError(`Invalid model catalogue: ${result.error.message}`);
  }
  const catalog = result.data;
  const problems = referenceProblems(catalog);
  if (problems.length > 0) {
    throw new CatalogError(`Invalid model catalogue: ${problems.join("; ")}`);
  }
  return catalog;
}

function referenceProblems(catalog: Catalog): string[] {
  const problems: string[] = [];
  const models = new Map(catalog.models.map((m) => [m.id, m]));
  if (models.size !== catalog.models.length) problems.push("model ids repeat");

  const classIds = catalog.classes.map((c) => c.id);
  if (classIds.join() !== DEVICE_CLASSES.join()) {
    problems.push(`classes must be ${DEVICE_CLASSES.join(", ")} in order`);
  }

  for (const id of catalog.ladder) {
    const model = models.get(id);
    if (!model) problems.push(`ladder names unknown model ${id}`);
    else if (model.role !== "default") problems.push(`ladder model ${id} is not a default`);
  }
  if (new Set(catalog.ladder).size !== catalog.ladder.length)
    problems.push("ladder repeats a model");

  for (const cls of catalog.classes) {
    if (!catalog.ladder.includes(cls.defaultModel)) {
      problems.push(`class ${cls.id} default ${cls.defaultModel} is not on the ladder`);
    }
    if (cls.upgrade && !models.has(cls.upgrade.modelId)) {
      problems.push(`class ${cls.id} upgrade names unknown model ${cls.upgrade.modelId}`);
    }
  }

  if (catalog.policy.minContextSize > catalog.policy.preferredMinContextSize) {
    problems.push("minContextSize is above preferredMinContextSize");
  }
  return problems;
}

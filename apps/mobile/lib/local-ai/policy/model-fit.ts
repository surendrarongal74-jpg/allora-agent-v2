import type { Catalog, CatalogModel } from "../catalog/catalog-types";
import type { MemoryBudget } from "../device/device-types";

export type FitProblem = "weights" | "working_memory" | "below_measured_floor";

export type FitResult = {
  fits: boolean;
  weightsBytes: number;
  /** KV cache and buffers at the context size checked. */
  workingBytes: number;
  problems: FitProblem[];
};

export const workingBytesFor = (model: CatalogModel, contextSize: number): number =>
  model.memory.kvBytesPerToken * contextSize + model.memory.fixedBytes;

/**
 * Whether the model, at this context size, fits the measured budget. iOS checks its two pools
 * separately; Android checks the sum, with runtime overhead, against its one pool. Both honour the
 * model's own measured-memory floor.
 */
export function fitModel(
  model: CatalogModel,
  contextSize: number,
  budget: MemoryBudget,
  policy: Catalog["policy"],
): FitResult {
  const weightsBytes = model.weights.sizeBytes;
  const workingBytes = workingBytesFor(model, contextSize);
  const problems: FitProblem[] = [];

  if (budget.shared) {
    if ((weightsBytes + workingBytes) * policy.androidOverheadFactor > budget.weightsPoolBytes) {
      problems.push(weightsBytes >= workingBytes ? "weights" : "working_memory");
    }
  } else {
    if (weightsBytes > budget.weightsPoolBytes) problems.push("weights");
    if (workingBytes > budget.dirtyPoolBytes) problems.push("working_memory");
  }
  if (budget.availableBytes < model.memory.minMeasuredAvailableBytes[budget.platform]) {
    problems.push("below_measured_floor");
  }
  return { fits: problems.length === 0, weightsBytes, workingBytes, problems };
}

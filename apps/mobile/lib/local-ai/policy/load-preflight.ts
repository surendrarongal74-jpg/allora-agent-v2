import type { Catalog, CatalogModel } from "../catalog/catalog-types";
import type { MemoryBudget } from "../device/device-types";
import { fitModel, workingBytesFor } from "./model-fit";
import { contextCandidates } from "./select-model";

/**
 * The context a model is loaded with, checked against memory read right before the load: the size
 * asked for, kept within the model's limits, then halved until it fits. When even the smallest
 * context does not fit, the load is refused rather than left for the OS to kill the app.
 */

export class InsufficientMemory extends Error {
  constructor(
    readonly neededBytes: number,
    readonly budgetBytes: number,
  ) {
    super(
      `Not enough memory to load this model: needs about ${neededBytes} bytes, ${budgetBytes} available`,
    );
    this.name = "InsufficientMemory";
  }
}

export function planLoadContext(
  model: CatalogModel,
  requestedTokens: number,
  budget: MemoryBudget,
  policy: Catalog["policy"],
): number {
  const floor = policy.minContextSize;
  const start = Math.max(floor, Math.min(Math.floor(requestedTokens), model.context.max));
  for (const contextSize of contextCandidates(start, floor)) {
    const fit = fitModel(model, contextSize, budget, policy);
    // The measured-memory floor only gates picking a model by itself; a load the user asked for may go ahead.
    if (fit.problems.every((problem) => problem === "below_measured_floor")) return contextSize;
  }
  const working = workingBytesFor(model, floor);
  const needed = budget.shared
    ? Math.ceil((model.weights.sizeBytes + working) * policy.androidOverheadFactor)
    : Math.max(model.weights.sizeBytes, working);
  throw new InsufficientMemory(needed, Math.floor(budget.availableBytes));
}

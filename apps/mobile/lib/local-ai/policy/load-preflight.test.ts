import { describe, expect, test } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import { getModel } from "../catalog/catalog-lookup";
import { InsufficientMemory, planLoadContext } from "./load-preflight";
import { phone } from "./policy.test-support";

const { policy } = bundledCatalog;
const gemma = getModel(bundledCatalog, "gemma-4-e2b-qat");

describe("planLoadContext", () => {
  test("keeps a context the phone has memory for", () => {
    expect(planLoadContext(gemma, 8192, phone.android8().budget, policy)).toBe(8192);
  });

  test("keeps the context within the model's limits", () => {
    expect(planLoadContext(gemma, 1_000_000, phone.android16().budget, policy)).toBe(
      gemma.context.max,
    );
    expect(planLoadContext(gemma, 10, phone.android8().budget, policy)).toBe(
      policy.minContextSize,
    );
  });

  test("halves the context until it fits the memory read just now", () => {
    const tight = phone.android8().budget;
    // 3.3 GB holds the weights with a 4096-token cache, not an 8192-token one.
    const budget = { ...tight, weightsPoolBytes: 3.3e9, dirtyPoolBytes: 3.3e9 };
    expect(planLoadContext(gemma, 32_768, budget, policy)).toBe(4096);
  });

  test("refuses the load when even the smallest context does not fit", () => {
    const budget = { ...phone.android4().budget, weightsPoolBytes: 1e9, dirtyPoolBytes: 1e9 };
    expect(() => planLoadContext(gemma, 4096, budget, policy)).toThrow(InsufficientMemory);
  });
});

import { describe, expect, it } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import { getModel } from "../catalog/catalog-lookup";
import { GB } from "../device/device.test-support";
import { fitModel } from "./model-fit";
import { phone } from "./policy.test-support";

const { policy } = bundledCatalog;
const e4b = getModel(bundledCatalog, "gemma-4-e4b-qat");

describe("fitModel", () => {
  it("checks weights against the iOS share of RAM", () => {
    const small = { ...phone.iphone12().budget, weightsPoolBytes: 3 * GB };
    expect(fitModel(e4b, 16384, small, policy).problems).toEqual(["weights"]);
  });

  it("checks working memory against what iOS says the app may still use", () => {
    expect(fitModel(e4b, 16384, phone.iphone12(1.1).budget, policy).problems).toEqual([
      "working_memory",
    ]);
    expect(fitModel(e4b, 16384, phone.iphone12().budget, policy).fits).toBe(true);
  });

  it("adds Android's runtime overhead to the one shared pool", () => {
    const budget = phone.android8().budget;
    const exact = e4b.weights.sizeBytes + e4b.memory.kvBytesPerToken * 4096 + e4b.memory.fixedBytes;
    const pool = {
      ...budget,
      weightsPoolBytes: exact,
      dirtyPoolBytes: exact,
      availableBytes: 9 * GB,
    };
    expect(fitModel(e4b, 4096, pool, { ...policy, androidOverheadFactor: 1 }).fits).toBe(true);
    expect(fitModel(e4b, 4096, pool, policy).problems).toEqual(["weights"]);
  });

  it("honours the model's measured-memory floor", () => {
    const strict = {
      ...e4b,
      memory: { ...e4b.memory, minMeasuredAvailableBytes: { ios: 9 * GB, android: 9 * GB } },
    };
    expect(fitModel(strict, 4096, phone.iphone12().budget, policy).problems).toEqual([
      "below_measured_floor",
    ]);
  });
});

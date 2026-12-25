import { describe, expect, it } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import { getModel } from "../catalog/catalog-lookup";
import { COMPATIBILITY_LABELS, modelCompatibility } from "./compatibility";
import { phone } from "./policy.test-support";

const label = (modelId: string, profile = phone.android8(), tokensPerSecond?: number) =>
  COMPATIBILITY_LABELS[
    modelCompatibility(
      getModel(bundledCatalog, modelId),
      profile,
      bundledCatalog,
      tokensPerSecond === undefined ? undefined : { tokensPerSecond, measuredAt: 0 },
    ).level
  ];

describe("modelCompatibility", () => {
  it("says Runs Great for the phone's own default model", () => {
    expect(label("gemma-4-e2b-qat")).toBe("Runs Great");
  });

  it("says Not Compatible when the model does not load within the measured budget", () => {
    const result = modelCompatibility(
      getModel(bundledCatalog, "qwen3.5-9b"),
      phone.android4(),
      bundledCatalog,
    );
    expect(result.level).toBe("not_compatible");
    expect(result.needsRamGb).toBeGreaterThan(4);
  });

  it("says May Run Slowly once the model was measured under 8 tokens a second here", () => {
    expect(label("gemma-4-e2b-qat", phone.android8(), 5.5)).toBe("May Run Slowly");
  });

  it("keeps the memory verdict for a model measured at or above the floor", () => {
    expect(label("gemma-4-e2b-qat", phone.android8(), 8)).toBe("Runs Great");
  });

  it("never labels the same model differently without a new measurement", () => {
    expect(label("lfm3-1.7b", phone.android16())).toBe(label("lfm3-1.7b", phone.android16()));
  });

  it("gives one of the four labels for every model on every test phone", () => {
    const labels = new Set(Object.values(COMPATIBILITY_LABELS));
    for (const make of Object.values(phone)) {
      for (const model of bundledCatalog.models) {
        expect(labels.has(label(model.id, make()))).toBe(true);
      }
    }
  });
});

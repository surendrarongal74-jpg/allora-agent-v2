import { describe, expect, it } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import { getModel } from "../catalog/catalog-lookup";
import { listModels, modelFitFor } from "./model-list";
import { phone } from "./policy.test-support";
import { selectModel } from "./select-model";

describe("listModels", () => {
  it("puts the recommended model first, then by fit, smallest first", () => {
    const device = phone.android8();
    const rows = listModels(device, bundledCatalog, selectModel(device, bundledCatalog));
    expect(rows[0]).toMatchObject({ model: { id: "gemma-4-e2b-qat" }, recommended: true });
    const rank = { runs_well: 0, runs: 1, too_large: 2 };
    const levels = rows.slice(1).map((r) => rank[r.fit.level]);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    const runsWell = rows.filter((r) => r.fit.level === "runs_well" && !r.recommended);
    const sizes = runsWell.map((r) => r.model.weights.sizeBytes);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
  });

  it("leaves revoked models out", () => {
    const device = phone.android8();
    const catalog = { ...bundledCatalog, revoked: ["phi-4-mini"] };
    const rows = listModels(device, catalog, selectModel(device, catalog));
    expect(rows.map((r) => r.model.id)).not.toContain("phi-4-mini");
  });
});

describe("modelFitFor", () => {
  it("names the phone size that runs a model too large for this one", () => {
    const model = getModel(bundledCatalog, "gemma-4-e4b-qat");
    expect(modelFitFor(model, phone.android8(), bundledCatalog)).toEqual({
      level: "too_large",
      needsRamGb: 12,
    });
  });

  it("says a model sized for a bigger phone only runs, even when it fits", () => {
    const model = getModel(bundledCatalog, "gemma-4-e4b-qat");
    expect(modelFitFor(model, phone.tensor12(), bundledCatalog).level).toBe("runs");
  });
});

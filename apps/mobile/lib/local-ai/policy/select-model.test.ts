import { describe, expect, it } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import { GB } from "../device/device.test-support";
import { phone, withModel } from "./policy.test-support";
import { selectModel, stepDown } from "./select-model";

describe("selectModel", () => {
  it("gives each class its default at the class context", () => {
    expect(selectModel(phone.android4(), bundledCatalog)).toMatchObject({
      model: { id: "lfm3-1.7b" },
      contextSize: 4096,
      reason: "class_default",
    });
    expect(selectModel(phone.android8(), bundledCatalog).model.id).toBe("gemma-4-e2b-qat");
    expect(selectModel(phone.android16(), bundledCatalog)).toMatchObject({
      model: { id: "qwen3.5-9b" },
      contextSize: 16384,
    });
  });

  it("shortens the context before giving up on a model", () => {
    const heavyCache = withModel("gemma-4-e2b-qat", (m) => ({
      ...m,
      memory: { ...m.memory, kvBytesPerToken: 250_000 },
    }));
    expect(selectModel(phone.android8(), heavyCache)).toMatchObject({
      model: { id: "gemma-4-e2b-qat" },
      contextSize: 4096,
      reason: "class_default",
    });
  });

  it("steps down when the default does not fit, and says why", () => {
    const needsMore = withModel("gemma-4-e2b-qat", (m) => ({
      ...m,
      memory: { ...m.memory, minMeasuredAvailableBytes: { ios: 99 * GB, android: 99 * GB } },
    }));
    expect(selectModel(phone.android8(), needsMore)).toMatchObject({
      model: { id: "lfm3-1.7b" },
      reason: "stepped_down",
      skipped: [{ modelId: "gemma-4-e2b-qat", why: "memory" }],
    });
  });

  it("does not pick a model this phone has demoted", () => {
    const selection = selectModel(phone.android8(), bundledCatalog, {
      demoted: { "gemma-4-e2b-qat": "crashed" },
    });
    expect(selection).toMatchObject({
      model: { id: "lfm3-1.7b" },
      skipped: [{ modelId: "gemma-4-e2b-qat", why: "crashed" }],
    });
  });

  it("skips a revoked model", () => {
    const revoked = { ...bundledCatalog, revoked: ["qwen3.5-9b"] };
    expect(selectModel(phone.android16(), revoked)).toMatchObject({
      model: { id: "gemma-4-e4b-qat" },
      skipped: [{ modelId: "qwen3.5-9b", why: "revoked" }],
    });
  });

  it("falls back to the smallest model at the smallest context when nothing fits", () => {
    expect(selectModel(phone.unreadable(), bundledCatalog)).toMatchObject({
      model: { id: "lfm3-1.7b" },
      contextSize: bundledCatalog.policy.minContextSize,
      reason: "last_resort",
      fit: { fits: false },
    });
  });

  it("offers the class upgrade beside the default", () => {
    expect(selectModel(phone.android6(), bundledCatalog)).toMatchObject({
      model: { id: "lfm3-1.7b" },
      upgradeOffer: { model: { id: "gemma-4-e2b-qat" } },
    });
  });

  it("offers an upgrade with a memory floor only when the phone measures above it", () => {
    expect(selectModel(phone.iphone12(), bundledCatalog).upgradeOffer).toBeUndefined();
    expect(selectModel(phone.iphone12(7.5), bundledCatalog).upgradeOffer?.model.id).toBe(
      "qwen3.5-9b",
    );
  });

  it("replaces the default with an automatic upgrade", () => {
    const auto = {
      ...bundledCatalog,
      classes: bundledCatalog.classes.map((c) =>
        c.id === "B" ? { ...c, upgrade: { modelId: "gemma-4-e2b-qat", mode: "auto" as const } } : c,
      ),
    };
    expect(selectModel(phone.android6(), auto)).toMatchObject({
      model: { id: "gemma-4-e2b-qat" },
      reason: "upgraded",
    });
  });
});

describe("stepDown", () => {
  it("walks the ladder, and steps an alternative to the largest smaller default", () => {
    expect(stepDown(bundledCatalog, "gemma-4-e4b-qat")).toBe("gemma-4-e2b-qat");
    expect(stepDown(bundledCatalog, "lfm3-1.7b")).toBeNull();
    expect(stepDown(bundledCatalog, "qwen3.5-4b")).toBe("gemma-4-e2b-qat");
  });
});

import { describe, expect, it } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import { getModel } from "../catalog/catalog-lookup";
import { withModel } from "../policy/policy.test-support";
import { capabilitiesOf } from "./capabilities";

const model = (id: string) => getModel(bundledCatalog, id);

describe("capabilitiesOf", () => {
  it("marks only dedicated coder models as coding", () => {
    expect(capabilitiesOf(model("qwen2.5-coder-7b")).coding).toBe(true);
    expect(capabilitiesOf(model("qwen3.5-4b")).coding).toBe(false);
  });

  it("takes reasoning from the catalogue's thinking flag", () => {
    expect(capabilitiesOf(model("deepseek-r1-qwen-1.5b")).reasoning).toBe(true);
    expect(capabilitiesOf(model("phi-4-mini")).reasoning).toBe(false);
  });

  it("keeps tools and vision off on the phone even when the model has them", () => {
    const caps = capabilitiesOf(model("gemma-4-e4b-qat"));
    expect(caps).toMatchObject({ text: true, toolCalling: false, vision: false });
  });

  it("uses the loaded context size, else the catalogue default", () => {
    expect(capabilitiesOf(model("lfm3-1.7b")).contextTokens).toBe(4096);
    expect(capabilitiesOf(model("lfm3-1.7b"), 2048).contextTokens).toBe(2048);
  });

  it("lists languages only where the catalogue states them", () => {
    expect(capabilitiesOf(model("lfm3-1.7b")).languages).toEqual([]);
    const catalog = withModel("lfm3-1.7b", (m) => ({ ...m, languages: ["en", "hi"] }));
    expect(capabilitiesOf(getModel(catalog, "lfm3-1.7b")).languages).toEqual(["en", "hi"]);
  });
});

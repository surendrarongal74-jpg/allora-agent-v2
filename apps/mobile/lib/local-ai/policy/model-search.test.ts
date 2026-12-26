import { describe, expect, it } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import { searchModels } from "./model-search";

const ids = (query: string, filter = {}) =>
  searchModels(bundledCatalog.models, query, filter).map((m) => m.id);

describe("searchModels", () => {
  it("returns every model, in catalogue order, for an empty query", () => {
    expect(ids("  ")).toEqual(bundledCatalog.models.map((m) => m.id));
  });

  it("matches the family and name without regard to case", () => {
    const gemma = ids("GEMMA");
    expect(gemma.length).toBeGreaterThan(0);
    expect(gemma.every((id) => id.startsWith("gemma"))).toBe(true);
  });

  it("needs every word to match", () => {
    expect(ids("gemma qwen")).toEqual([]);
  });

  it("finds models by what they can do, from the catalogue's own flags", () => {
    const vision = bundledCatalog.models.filter((m) => m.capabilities.vision).map((m) => m.id);
    expect(ids("", { capabilities: ["vision"] })).toEqual(vision);
    expect(ids("vision")).toEqual(expect.arrayContaining(vision));
  });

  it("keeps only open-source licences when asked", () => {
    const open = bundledCatalog.models.filter((m) => m.licence.openSource).map((m) => m.id);
    expect(ids("", { openSourceOnly: true })).toEqual(open);
  });

  it("filters by a language the model card states", () => {
    const withLanguages = bundledCatalog.models.find((m) => (m.languages ?? []).length > 0);
    if (!withLanguages?.languages?.[0]) return;
    expect(ids("", { language: withLanguages.languages[0] })).toContain(withLanguages.id);
  });
});

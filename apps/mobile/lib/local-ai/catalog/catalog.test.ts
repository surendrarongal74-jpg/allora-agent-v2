import { describe, expect, it } from "vitest";
import bundled from "./bundled-catalog.json";
import { fileUrl } from "./catalog-lookup";
import { CatalogError, parseCatalog } from "./parse-catalog";

describe("parseCatalog", () => {
  it("rejects a ladder that names a model the catalogue lacks", () => {
    const catalog = { ...bundled, ladder: [...bundled.ladder, "missing-model"] };
    expect(() => parseCatalog(catalog)).toThrow(/ladder names unknown model missing-model/);
  });

  it("rejects a class whose default is not on the ladder", () => {
    const classes = bundled.classes.map((c) =>
      c.id === "A" ? { ...c, defaultModel: "qwen3.5-4b" } : c,
    );
    expect(() => parseCatalog({ ...bundled, classes })).toThrow(
      /class A default qwen3.5-4b is not on the ladder/,
    );
  });

  it("rejects a catalogue missing a device class", () => {
    const classes = bundled.classes.filter((c) => c.id !== "E");
    expect(() => parseCatalog({ ...bundled, classes })).toThrow(CatalogError);
  });

  it("rejects weights without a pinned revision", () => {
    const models = bundled.models.map((m) => ({
      ...m,
      weights: { ...m.weights, revision: "main" },
    }));
    expect(() => parseCatalog({ ...bundled, models })).toThrow(CatalogError);
  });
});

describe("fileUrl", () => {
  it("downloads from the pinned revision and encodes the path", () => {
    const revision = "0".repeat(40);
    expect(
      fileUrl({
        repo: "owner/repo",
        path: "dir/a b.gguf",
        revision,
        sizeBytes: 1,
        sha256: "0".repeat(64),
        quant: "Q4_K_M",
      }),
    ).toBe(`https://huggingface.co/owner/repo/resolve/${revision}/dir/a%20b.gguf`);
  });
});

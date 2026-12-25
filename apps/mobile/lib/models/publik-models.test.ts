import { describe, expect, it } from "vitest";
import { offeredPublikModelIds } from "./publik-models";

describe("offeredPublikModelIds", () => {
  it("puts available publik tiers first and preserves exact model IDs", () => {
    expect(
      offeredPublikModelIds({
        data: [
          { id: "openai/gpt-latest", available: true },
          { id: "publik-smart", available: true },
          { id: "publik-fast", available: true },
          { id: "publik-balanced", available: true },
          { id: "anthropic/claude-opus-latest", available: true },
        ],
      }),
    ).toEqual([
      "publik-balanced",
      "publik-fast",
      "publik-smart",
      "openai/gpt-latest",
      "anthropic/claude-opus-latest",
    ]);
  });

  it("filters unavailable models and bare compatibility aliases", () => {
    expect(
      offeredPublikModelIds({
        data: [
          { id: "gpt-4o", available: true },
          { id: "claude-opus-latest", available: true },
          { id: "openai/gpt-latest", available: false },
          { id: "anthropic/claude-sonnet-latest", available: true },
        ],
      }),
    ).toEqual(["anthropic/claude-sonnet-latest"]);
  });

  it("handles malformed responses safely", () => {
    expect(offeredPublikModelIds(null)).toEqual([]);
    expect(offeredPublikModelIds({ data: "not-an-array" })).toEqual([]);
  });
});

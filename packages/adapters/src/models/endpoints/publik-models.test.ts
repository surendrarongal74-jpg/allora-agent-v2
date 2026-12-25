import { describe, expect, it } from "vitest";
import { offeredModels, publikOfferedModels } from "./publik-models.js";

describe("publikOfferedModels", () => {
  it("puts the tiers first, default first, and keeps exact names in their listed order", () => {
    expect(
      publikOfferedModels([
        "openai/gpt-5",
        "publik-smart",
        "anthropic/claude-sonnet-4-6",
        "publik-fast",
        "publik-balanced",
      ]),
    ).toEqual([
      "publik-balanced",
      "publik-fast",
      "publik-smart",
      "openai/gpt-5",
      "anthropic/claude-sonnet-4-6",
    ]);
  });

  it("leaves out bare names publik would answer with a tier's model", () => {
    expect(
      publikOfferedModels(["publik-default", "gpt-4o", "claude-opus-5", "anthropic/claude-opus-5"]),
    ).toEqual(["anthropic/claude-opus-5"]);
  });

  it("offers no tier the server did not list", () => {
    expect(publikOfferedModels(["publik-fast"])).toEqual(["publik-fast"]);
  });
});

describe("offeredModels", () => {
  it("leaves other servers' lists as they are", () => {
    expect(offeredModels("api.example.test", ["gpt-4o", "b/c"])).toEqual(["gpt-4o", "b/c"]);
  });
});

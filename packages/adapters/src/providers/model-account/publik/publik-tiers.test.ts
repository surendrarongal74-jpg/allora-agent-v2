import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parsePublikModels } from "./publik-catalog.js";
import {
  ALLORA_TIERS,
  alloraTierOffers,
  choosePublikModel,
  exactModelsByVendor,
  publikResolvesTo,
} from "./publik-tiers.js";

/** publik's live GET /models of 2026-12-25 (tiers, pinned names and two aliases; no keys). */
const live: unknown = JSON.parse(
  readFileSync(new URL("./fixtures/models-2026-12-25.json", import.meta.url), "utf8"),
);
const listed = parsePublikModels(live);

describe("ALLORA tiers", () => {
  it("are Fast, Balanced and Smart over publik's tiers", () => {
    expect(ALLORA_TIERS.map((tier) => [tier.label, tier.publikModel])).toEqual([
      ["ALLORA Fast", "publik-fast"],
      ["ALLORA Balanced", "publik-balanced"],
      ["ALLORA Smart", "publik-smart"],
    ]);
  });

  it("are all enabled by the live list, with the model each resolved to that day", () => {
    const offers = alloraTierOffers(listed, publikResolvesTo(live));
    expect(offers.map((offer) => offer.enabled)).toEqual([true, true, true]);
    expect(offers.find((offer) => offer.id === "balanced")?.servedBy).toBe("xiaomi/mimo-v2.6-pro");
    expect(offers.find((offer) => offer.id === "smart")?.servedBy).toBe("openai/gpt-6-sol");
  });

  it("stay off when publik does not list them or lists them unavailable", () => {
    const offers = alloraTierOffers(
      parsePublikModels({ data: [{ id: "publik-fast", available: false }] }),
    );
    expect(offers.map((offer) => offer.enabled)).toEqual([false, false, false]);
    expect(offers[0]?.reason).toContain("unavailable");
    expect(offers[2]?.reason).toContain("does not list");
    expect(alloraTierOffers([]).every((offer) => !offer.enabled)).toBe(true);
  });
});

describe("exact model selection", () => {
  it("accepts listed, available exact names and tiers", () => {
    expect(choosePublikModel(listed, "anthropic/claude-opus-4-6")).toEqual({
      ok: true,
      model: "anthropic/claude-opus-4-6",
      kind: "exact",
    });
    expect(choosePublikModel(listed, "publik-smart")).toMatchObject({ ok: true, kind: "tier" });
  });

  it("refuses bare aliases and names the live list does not carry", () => {
    expect(choosePublikModel(listed, "claude-opus-5")).toEqual({ ok: false, reason: "alias" });
    expect(choosePublikModel(listed, "openai/gpt-7")).toEqual({ ok: false, reason: "not_listed" });
  });

  it("refuses unavailable and fellows-only names", () => {
    const rows = parsePublikModels({
      data: [
        { id: "a/off", kind: "pinned", available: false },
        { id: "b/fellows", kind: "pinned", available: true, fellows_only: true },
      ],
    });
    expect(choosePublikModel(rows, "a/off")).toEqual({ ok: false, reason: "unavailable" });
    expect(choosePublikModel(rows, "b/fellows")).toEqual({ ok: false, reason: "fellows_only" });
  });

  it("groups exact names by maker with their listed price", () => {
    const groups = exactModelsByVendor(listed);
    expect(groups[0]?.vendor).toBe("anthropic");
    const opus = groups[0]?.models.find((model) => model.id === "anthropic/claude-opus-4-6");
    expect(opus?.price).toEqual({ inputPerMillionUsd: 5, outputPerMillionUsd: 25 });
    expect(opus?.details.contextWindow).toBe(1_000_000);
    expect(groups.flatMap((group) => group.models).every((model) => model.kind === "exact")).toBe(
      true,
    );
  });
});

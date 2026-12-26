import { describe, expect, it } from "vitest";
import { MODEL_ACCOUNT_STATES, trialEnding } from "./model-account-state.js";

const NOW = Date.parse("2026-12-25T00:00:00Z");

describe("trialEnding", () => {
  it("is true in the last day or with 10% or less left", () => {
    expect(
      trialEnding({ usedPercent: 10, resetsAt: new Date(NOW + 3_600_000).toISOString() }, NOW),
    ).toBe(true);
    expect(trialEnding({ usedPercent: 90, resetsAt: null }, NOW)).toBe(true);
    expect(
      trialEnding({ usedPercent: 50, resetsAt: new Date(NOW + 3 * 86_400_000).toISOString() }, NOW),
    ).toBe(false);
    expect(trialEnding({ usedPercent: null, resetsAt: null }, NOW)).toBe(false);
  });
  it("names the five states the spec asks for", () => {
    expect(MODEL_ACCOUNT_STATES).toEqual([
      "trial_active",
      "trial_ending",
      "trial_expired",
      "paid",
      "disconnected",
    ]);
  });
});

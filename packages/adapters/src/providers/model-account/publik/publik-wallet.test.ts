import { describe, expect, it } from "vitest";
import { listedPrice, parsePublikModels, prettyModelName } from "./publik-catalog.js";
import type { PublikRateLimitedError } from "./publik-usage.js";
import { PublikPaymentRequiredError, publikCallError, publikCallUsage } from "./publik-usage.js";
import {
  PublikUnreachableError,
  planInsideUrl,
  publikAccountState,
  publikPage,
  publikWalletFrom,
  readPublikWallet,
  signInEmbedUrl,
} from "./publik-wallet.js";

const NOW = Date.parse("2026-12-25T12:00:00Z");
const hours = (h: number) => new Date(NOW + h * 3_600_000).toISOString();

describe("publikAccountState", () => {
  it("is disconnected until the install is claimed", () => {
    expect(publikAccountState({ claim_state: "anonymous" }, NOW)).toBe("disconnected");
  });
  it("is paid with a plan, a pack, or pack money left", () => {
    expect(
      publikAccountState({ claim_state: "claimed", plan: { kind: "plan", id: "pro" } }, NOW),
    ).toBe("paid");
    expect(publikAccountState({ claim_state: "claimed", plan: { kind: "pack" } }, NOW)).toBe(
      "paid",
    );
    expect(publikAccountState({ claim_state: "claimed", pack: { remaining_micros: 5 } }, NOW)).toBe(
      "paid",
    );
    expect(
      publikAccountState({ claim_state: "claimed", plan: { kind: "plan", id: "none" } }, NOW),
    ).toBe("trial_expired");
  });
  it("tells a running trial from one about to end and one that is over", () => {
    expect(
      publikAccountState({ claim_state: "claimed", used_percent: 20, resets_at: hours(72) }, NOW),
    ).toBe("trial_active");
    expect(
      publikAccountState({ claim_state: "claimed", used_percent: 20, resets_at: hours(3) }, NOW),
    ).toBe("trial_ending");
    expect(
      publikAccountState({ claim_state: "claimed", used_percent: 95, resets_at: hours(72) }, NOW),
    ).toBe("trial_ending");
    expect(
      publikAccountState({ claim_state: "claimed", used_percent: 100, resets_at: hours(72) }, NOW),
    ).toBe("trial_expired");
    expect(
      publikAccountState({ claim_state: "claimed", used_percent: 20, resets_at: hours(-1) }, NOW),
    ).toBe("trial_expired");
    expect(publikAccountState({ claim_state: "claimed" }, NOW)).toBe("trial_expired");
  });
  it("counts starter money as a trial, ending when 10% or less is left", () => {
    expect(
      publikAccountState(
        { claim_state: "claimed", balance_micros: 100, prepaid_remaining_percent: 50 },
        NOW,
      ),
    ).toBe("trial_active");
    expect(
      publikAccountState(
        { claim_state: "claimed", balance_micros: 100, prepaid_remaining_percent: 8 },
        NOW,
      ),
    ).toBe("trial_ending");
  });
});

describe("publik pages", () => {
  it("only ever hands out publik's own pages", () => {
    expect(publikPage("https://publikhq.com/wallet")).toBe("https://publikhq.com/wallet");
    expect(publikPage("https://evil.example/publikhq.com")).toBeNull();
    expect(publikPage("https://publikhq.com.evil.example/")).toBeNull();
    expect(publikPage("javascript:alert(1)")).toBeNull();
    expect(publikPage(42)).toBeNull();
  });
  it("builds the in-page sign-in from the claim URL when there is no embed URL", () => {
    expect(signInEmbedUrl(null, "https://publikhq.com/claim/x")).toBe(
      "https://publikhq.com/embed/claim/x",
    );
    expect(signInEmbedUrl("https://publikhq.com/claim/x", null)).toBeNull();
  });
  it("prefers the plans page once signed in", () => {
    expect(
      planInsideUrl({
        plan_embed_url: "https://publikhq.com/embed/plan/t",
        embed_url: "https://publikhq.com/embed/claim/c",
      }),
    ).toBe("https://publikhq.com/embed/plan/t");
    expect(planInsideUrl({ embed_url: "https://publikhq.com/embed/claim/c" })).toBe(
      "https://publikhq.com/embed/claim/c",
    );
  });
  it("puts no amount of money in what it returns", () => {
    const wallet = publikWalletFrom(
      { claim_state: "claimed", balance_micros: 9_000_000, used_percent: 140 },
      NOW,
    );
    expect(JSON.stringify(wallet)).not.toContain("9000000");
    expect(wallet.status.usedPercent).toBe(100);
  });
});

describe("readPublikWallet", () => {
  const answer = (status: number, body: unknown) =>
    (async () =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
      })) as unknown as typeof fetch;

  it("reads a wallet", async () => {
    const result = await readPublikWallet("pk_x", {
      fetch: answer(200, { claim_state: "claimed" }),
      now: NOW,
    });
    expect(result).toMatchObject({ kind: "wallet", wallet: { claimed: true } });
  });
  it("ends the key only on publik's own 401/403 JSON", async () => {
    expect(
      await readPublikWallet("pk_x", {
        fetch: answer(401, { error: { type: "invalid_key", message: "gone" } }),
      }),
    ).toEqual({
      kind: "ended",
      message: "gone",
    });
    await expect(
      readPublikWallet("pk_x", { fetch: answer(401, "<html>portal</html>") }),
    ).rejects.toBeInstanceOf(PublikUnreachableError);
    await expect(
      readPublikWallet("pk_x", { fetch: answer(503, { error: { type: "down" } }) }),
    ).rejects.toBeInstanceOf(PublikUnreachableError);
    await expect(
      readPublikWallet("pk_x", { fetch: answer(200, { nope: true }) }),
    ).rejects.toBeInstanceOf(PublikUnreachableError);
  });
});

describe("publik catalogue", () => {
  it("pretty-prints vendor model names", () => {
    expect(prettyModelName("anthropic/claude-sonnet-4-6")).toBe("Claude Sonnet 4.6");
    expect(prettyModelName("publik-fast")).toBe("Publik Fast");
  });
  it("reads both price shapes and never guesses one", () => {
    expect(listedPrice({ pricing: { input: 3, output: 15 } })).toEqual({
      inputPerMillionUsd: 3,
      outputPerMillionUsd: 15,
    });
    expect(listedPrice({ pricing: { prompt: "0.000001", completion: "0.000002" } })).toEqual({
      inputPerMillionUsd: 1,
      outputPerMillionUsd: 2,
    });
    expect(listedPrice({})).toBeNull();
    expect(listedPrice({ pricing: { input: -1 } })).toBeNull();
  });
  it("lists tiers first, then exact names; never bare aliases; marks unavailable and fellows-only rows", () => {
    const models = parsePublikModels({
      data: [
        { id: "gpt-4o" },
        { id: "openai/gpt-6-sol", kind: "pinned", available: false },
        { id: "publik-smart" },
        { id: "anthropic/claude-opus-5", available: true, fellows_only: true },
        { id: "publik-fast", available: false },
        { id: "z-ai/glm-5.3-flash", kind: "alias" },
      ],
    });
    expect(models.map((m) => m.id)).toEqual([
      "publik-fast",
      "publik-smart",
      "openai/gpt-6-sol",
      "anthropic/claude-opus-5",
    ]);
    expect(models[0]?.available).toBe(false);
    expect(models[2]).toMatchObject({ kind: "exact", vendor: "openai", available: false });
    expect(models[3]?.fellowsOnly).toBe(true);
    expect(parsePublikModels(null)).toEqual([]);
  });
});

describe("publik usage and refusals", () => {
  it("reads the usage headers as micros and a share", () => {
    const usage = publikCallUsage(
      new Headers({
        "x-publik-model": "z-ai/glm-5.3-flash",
        "x-publik-charge-micros": "1200",
        "x-publik-week-used": "25",
        "x-publik-week-budget": "200",
      }),
    );
    expect(usage).toMatchObject({
      model: "z-ai/glm-5.3-flash",
      chargeMicros: 1200,
      usedPercent: 12.5,
      reservedMicros: null,
    });
    expect(
      publikCallUsage(new Headers({ "x-publik-charge-micros": "-4" })).chargeMicros,
    ).toBeNull();
  });
  it("turns a 402 into one way to fix it, inside the app when possible", () => {
    const error = publikCallError(
      402,
      {
        error: {
          message: "Add credit",
          top_up_url: "https://publikhq.com/wallet",
          plan_embed_url: "https://publikhq.com/embed/plan/t",
          features: ["chat", 3],
        },
      },
      new Headers(),
    );
    expect(error).toBeInstanceOf(PublikPaymentRequiredError);
    const payment = error as PublikPaymentRequiredError;
    expect(payment.insideUrl).toBe("https://publikhq.com/embed/plan/t");
    expect(payment.url).toBeNull();
    expect(payment.features).toEqual(["chat"]);
  });
  it("tells a spent budget from a per-minute limit", () => {
    const spent = publikCallError(
      429,
      { error: { type: "week_budget_reached" } },
      new Headers(),
    ) as PublikRateLimitedError;
    expect(spent.spent).toBe(true);
    const busy = publikCallError(
      429,
      {},
      new Headers({ "retry-after": "5" }),
      NOW,
    ) as PublikRateLimitedError;
    expect(busy.spent).toBe(false);
    expect(busy.retryAfterMs).toBe(5000);
    expect(publikCallError(500, {}, new Headers())).toBeNull();
  });
});

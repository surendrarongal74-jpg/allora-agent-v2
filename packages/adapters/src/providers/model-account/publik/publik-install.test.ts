import { describe, expect, it } from "vitest";
import {
  createModelAccountProvider,
  usageOptOutFrom,
} from "../../../model-accounts/model-account-factory.js";
import { PublikModelAccountProvider } from "./publik-account.js";
import {
  APP_SLUG,
  installIdFor,
  memoryPublikInstallStore,
  PublikInstalls,
  PublikNotConfiguredError,
  publikInstallConfigFrom,
} from "./publik-install.js";

const SECRET = "s".repeat(40);
const config = { appToken: "pat_test_token", installSecret: SECRET };

type Call = {
  method: string;
  url: string;
  body: Record<string, unknown> | null;
  auth: string | null;
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A fake publik: answers are queued per "METHOD /path". */
function fakePublik(routes: Record<string, Array<() => Response>>) {
  const calls: Call[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const path = new URL(url).pathname.replace("/api/v1", "");
    const headers = new Headers(init?.headers);
    calls.push({
      method,
      url,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      auth: headers.get("authorization"),
    });
    const queue = routes[`${method} ${path}`];
    const next = queue && (queue.length > 1 ? queue.shift() : queue[0]);
    if (!next) throw new TypeError("fetch failed");
    return next();
  }) as typeof fetch;
  return { impl, calls };
}

const wallet = (claim_state: "anonymous" | "claimed", extra: Record<string, unknown> = {}) =>
  json(200, {
    claim_state,
    claim_url: "https://publikhq.com/claim/abc",
    embed_url: "https://publikhq.com/embed/claim/abc",
    ...extra,
  });

describe("publik install config", () => {
  it("stays off without both server values", () => {
    expect(publikInstallConfigFrom({})).toBeNull();
    expect(publikInstallConfigFrom({ PUBLIK_APP_TOKEN: "pat_x" })).toBeNull();
    expect(
      publikInstallConfigFrom({ PUBLIK_APP_TOKEN: "pat_x", PUBLIK_INSTALL_SECRET: "short" }),
    ).toBeNull();
    expect(
      publikInstallConfigFrom({ PUBLIK_APP_TOKEN: "pk_x", PUBLIK_INSTALL_SECRET: SECRET }),
    ).toBeNull();
    expect(
      publikInstallConfigFrom({ PUBLIK_APP_TOKEN: " pat_x ", PUBLIK_INSTALL_SECRET: SECRET }),
    ).toEqual({ appToken: "pat_x", installSecret: SECRET });
  });

  it("uses ALLORA's own listing slug", () => {
    expect(APP_SLUG).toBe("allora-agent-v2");
  });

  it("factory returns null without config, so publik stays optional", () => {
    const store = memoryPublikInstallStore();
    expect(createModelAccountProvider({}, { store })).toBeNull();
    expect(
      createModelAccountProvider(
        { PUBLIK_APP_TOKEN: "pat_x", PUBLIK_INSTALL_SECRET: SECRET },
        { store },
      ),
    ).toBeInstanceOf(PublikModelAccountProvider);
  });

  it("reads the usage opt-outs", () => {
    expect(usageOptOutFrom({})).toBe(false);
    expect(usageOptOutFrom({ DO_NOT_TRACK: "1" })).toBe(true);
    expect(usageOptOutFrom({ DO_NOT_TRACK: "0" })).toBe(false);
    expect(usageOptOutFrom({ PUBLIK_TELEMETRY: "off" })).toBe(true);
  });
});

describe("installIdFor", () => {
  it("is a stable UUID v4 shape per user and generation", () => {
    const a = installIdFor(SECRET, "user-1");
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(installIdFor(SECRET, "user-1")).toBe(a);
    expect(installIdFor(SECRET, "user-2")).not.toBe(a);
    expect(installIdFor(SECRET, "user-1", 1)).not.toBe(a);
    expect(installIdFor("t".repeat(40), "user-1")).not.toBe(a);
  });

  it("refuses a short secret", () => {
    expect(() => installIdFor("short", "u")).toThrow(PublikNotConfiguredError);
    expect(
      () =>
        new PublikInstalls({
          config: { ...config, installSecret: "x" },
          store: memoryPublikInstallStore(),
        }),
    ).toThrow(PublikNotConfiguredError);
    expect(
      () =>
        new PublikInstalls({
          config: { ...config, appToken: "nope" },
          store: memoryPublikInstallStore(),
        }),
    ).toThrow(PublikNotConfiguredError);
  });
});

describe("PublikInstalls.ensureUser", () => {
  it("mints one install with the app token, then asks the person to sign in", async () => {
    const publik = fakePublik({
      "POST /installs": [() => json(201, { key: "pk_one", claim_state: "anonymous" })],
      "GET /wallet": [() => wallet("anonymous")],
    });
    const store = memoryPublikInstallStore();
    const installs = new PublikInstalls({ config, store, fetch: publik.impl });
    const state = await installs.ensureUser("user-1");
    expect(state).toEqual({ state: "sign_in", signInUrl: "https://publikhq.com/embed/claim/abc" });
    const mint = publik.calls[0];
    expect(mint?.body).toMatchObject({
      app_token: "pat_test_token",
      app_slug: "allora-agent-v2",
      os: "web",
      install_id: installIdFor(SECRET, "user-1"),
      dialects: ["chat_completions"],
    });
    expect(publik.calls[1]?.auth).toBe("Bearer pk_one");
    expect(await installs.keyFor("user-1")).toBeNull();
  });

  it("gives the key once the person has signed in, and skips the wallet for 10 minutes", async () => {
    let now = 1_000_000;
    const publik = fakePublik({
      "POST /installs": [() => json(201, { key: "pk_two" })],
      "GET /wallet": [() => wallet("claimed")],
    });
    const installs = new PublikInstalls({
      config,
      store: memoryPublikInstallStore(),
      fetch: publik.impl,
      now: () => now,
    });
    expect(await installs.ensureUser("u")).toMatchObject({ state: "claimed" });
    expect(await installs.keyFor("u")).toBe("pk_two");
    now += 60_000;
    await installs.ensureUser("u");
    expect(publik.calls.filter((c) => c.url.endsWith("/wallet"))).toHaveLength(1);
  });

  it("moves to the next generation on a replay (200) or a revoked install", async () => {
    const publik = fakePublik({
      "POST /installs": [
        () => json(200, { install_id: "replayed" }),
        () => json(409, { error: { type: "install_revoked" } }),
        () => json(201, { key: "pk_three" }),
      ],
      "GET /wallet": [() => wallet("anonymous")],
    });
    const store = memoryPublikInstallStore();
    const installs = new PublikInstalls({
      config,
      store,
      fetch: publik.impl,
      sleep: async () => {},
    });
    await installs.ensureUser("u");
    const ids = publik.calls.filter((c) => c.method === "POST").map((c) => c.body?.install_id);
    expect(ids).toEqual([0, 1, 2].map((g) => installIdFor(SECRET, "u", g)));
    expect((await store.get("u"))?.generation).toBe(2);
  });

  it("mints again when publik ended the key (401 JSON)", async () => {
    const publik = fakePublik({
      "POST /installs": [() => json(201, { key: "pk_old" }), () => json(201, { key: "pk_new" })],
      "GET /wallet": [
        () => json(401, { error: { type: "invalid_key", message: "revoked" } }),
        () => wallet("anonymous"),
      ],
    });
    const store = memoryPublikInstallStore();
    const installs = new PublikInstalls({ config, store, fetch: publik.impl });
    expect((await installs.ensureUser("u")).state).toBe("sign_in");
    expect((await store.get("u"))?.key).toBe("pk_new");
    expect((await store.get("u"))?.generation).toBe(1);
  });

  it("says unreachable when publik cannot be reached and nobody signed in before", async () => {
    const publik = fakePublik({});
    const installs = new PublikInstalls({
      config,
      store: memoryPublikInstallStore(),
      fetch: publik.impl,
    });
    expect(await installs.ensureUser("u")).toEqual({
      state: "unreachable",
      message: "publik is not reachable. Check your connection.",
    });
  });

  it("keeps a signed-in person connected while publik is unreachable", async () => {
    let now = 0;
    const store = memoryPublikInstallStore();
    await store.set("u", {
      installId: "i",
      key: "pk_k",
      generation: 0,
      claimed: true,
      checkedAt: 0,
      seenAt: 0,
      eventAt: 0,
    });
    now = 60 * 60_000;
    const installs = new PublikInstalls({
      config,
      store,
      fetch: fakePublik({}).impl,
      now: () => now,
    });
    expect(await installs.ensureUser("u")).toEqual({ state: "claimed", installId: "i" });
  });

  it("surfaces a refused app token as a configuration error", async () => {
    const publik = fakePublik({
      "POST /installs": [() => json(401, { error: { type: "bad_token" } })],
    });
    const installs = new PublikInstalls({
      config,
      store: memoryPublikInstallStore(),
      fetch: publik.impl,
    });
    await expect(installs.ensureUser("u")).rejects.toThrow(PublikNotConfiguredError);
  });

  it("shares one mint between concurrent calls for the same person", async () => {
    const publik = fakePublik({
      "POST /installs": [() => json(201, { key: "pk_once" })],
      "GET /wallet": [() => wallet("anonymous")],
    });
    const installs = new PublikInstalls({
      config,
      store: memoryPublikInstallStore(),
      fetch: publik.impl,
    });
    await Promise.all([installs.ensureUser("u"), installs.ensureUser("u")]);
    expect(publik.calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("disconnect forgets only the publik install", async () => {
    const store = memoryPublikInstallStore();
    await store.set("u", {
      installId: "i",
      key: "pk_k",
      generation: 0,
      claimed: true,
      checkedAt: 0,
      seenAt: 0,
      eventAt: 0,
    });
    await store.set("other", {
      installId: "j",
      key: "pk_j",
      generation: 0,
      claimed: true,
      checkedAt: 0,
      seenAt: 0,
      eventAt: 0,
    });
    const installs = new PublikInstalls({ config, store });
    await installs.disconnect("u");
    expect(await store.get("u")).toBeNull();
    expect(await installs.keyFor("other")).toBe("pk_j");
  });
});

describe("PublikInstalls.trackActive", () => {
  const claimed = {
    installId: "i",
    key: "pk_k",
    generation: 0,
    claimed: true,
    checkedAt: 0,
    seenAt: 0,
    eventAt: 0,
  };

  it("sends app_opened, then active_session after 30 minutes, then nothing in between", async () => {
    let now = 10 * 60 * 60_000;
    const publik = fakePublik({ "POST /telemetry": [() => json(202, {})] });
    const store = memoryPublikInstallStore();
    await store.set("u", claimed);
    const installs = new PublikInstalls({ config, store, fetch: publik.impl, now: () => now });
    await installs.trackActive("u");
    now += 5 * 60_000;
    await installs.trackActive("u");
    now += 26 * 60_000;
    await installs.trackActive("u");
    const events = publik.calls.map((c) => c.body?.event);
    expect(events).toEqual(["app_opened", "active_session"]);
    expect(publik.calls[0]?.body).toMatchObject({
      v: 1,
      app: "allora-agent-v2",
      install_id: "i",
      os: "web",
    });
  });

  it("sends nothing for a person who is not signed in or opted out, and never throws", async () => {
    const publik = fakePublik({});
    const store = memoryPublikInstallStore();
    await store.set("anon", { ...claimed, claimed: false });
    await store.set("off", { ...claimed, usageOff: true });
    await store.set("u", claimed);
    const installs = new PublikInstalls({
      config,
      store,
      fetch: publik.impl,
      now: () => 99 * 60 * 60_000,
    });
    await installs.trackActive("anon");
    await installs.trackActive("off");
    await installs.trackActive("u", true);
    expect(publik.calls).toHaveLength(0);
    const failing = new PublikInstalls({
      config,
      store,
      fetch: publik.impl,
      now: () => 99 * 60 * 60_000,
    });
    await expect(failing.trackActive("u")).resolves.toBeUndefined();
  });
});

describe("PublikModelAccountProvider", () => {
  it("reports disconnected without an install and the wallet's state once signed in", async () => {
    const store = memoryPublikInstallStore();
    const publik = fakePublik({
      "GET /wallet": [
        () =>
          wallet("claimed", {
            plan: { kind: "plan", id: "pro" },
            used_percent: 12.5,
            account: { handle: "ada" },
          }),
      ],
      "GET /models": [
        () =>
          json(200, {
            data: [{ id: "publik-fast" }, { id: "openai/gpt-5", kind: "pinned", available: true }],
          }),
      ],
    });
    const provider = new PublikModelAccountProvider({ config, store, fetch: publik.impl });
    expect((await provider.status("u")).state).toBe("disconnected");
    expect(await provider.models("u")).toEqual([]);
    await store.set("u", {
      installId: "i",
      key: "pk_k",
      generation: 0,
      claimed: true,
      checkedAt: 0,
      seenAt: 0,
      eventAt: 0,
    });
    expect(await provider.status("u")).toMatchObject({
      state: "paid",
      usedPercent: 12.5,
      handle: "ada",
    });
    expect((await provider.models("u")).map((m) => m.id)).toEqual(["publik-fast", "openai/gpt-5"]);
    expect(provider.describe().id).toBe("publik");
  });

  it("forgets an install publik ended", async () => {
    const store = memoryPublikInstallStore();
    await store.set("u", {
      installId: "i",
      key: "pk_k",
      generation: 0,
      claimed: true,
      checkedAt: 0,
      seenAt: 0,
      eventAt: 0,
    });
    const publik = fakePublik({
      "GET /wallet": [() => json(403, { error: { type: "install_revoked" } })],
    });
    const provider = new PublikModelAccountProvider({ config, store, fetch: publik.impl });
    expect((await provider.status("u")).state).toBe("disconnected");
    expect(await store.get("u")).toBeNull();
  });
});

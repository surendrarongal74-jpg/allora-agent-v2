// Adapted from publik's server module (https://publikhq.com/sdk/publik.server.ts.md: `installIdFor`,
// `mint`, `provision`, `ensureUser`, `track`) and AntiChat (https://github.com/fjenn/antichat-publik,
// MIT) src/publik/publik.ts `provision`. Changes for ALLORA: publik is an optional model provider,
// never a gate before the app; the store, fetch, clock and config are injected instead of module
// globals and process.env; ALLORA's own app token and listing are used (AntiChat's are never copied).
import { createHmac } from "node:crypto";
import { abortableDelay, deadlineSignal } from "@rakazo/core";
import { PUBLIK_API, PublikUnreachableError, readPublikWallet } from "./publik-wallet.js";

/** ALLORA's listing on publik: https://publikhq.com/allora-agent-v2 */
export const APP_SLUG = "allora-agent-v2";
export const APP_VERSION = "0.1.0";
const INSTALL_TIMEOUT_MS = 20_000;
const TELEMETRY_TIMEOUT_MS = 5_000;
const CLAIMED_RECHECK_MS = 10 * 60_000;
const TELEMETRY_INTERVAL_MS = 30 * 60_000;
const MAX_GENERATIONS = 8;
const REPLAY_WAITS = 3;
const REPLAY_WAIT_MS = 400;

/** What the server keeps for one person. `key` is a secret: it never leaves the server or reaches a log. */
export type PublikInstallRecord = {
  installId: string;
  key: string;
  generation: number;
  claimed: boolean;
  checkedAt: number;
  seenAt: number;
  eventAt: number;
  /** The person turned usage counting off in their settings. */
  usageOff?: boolean;
};

/** Where install records live: one per ALLORA user. */
export interface PublikInstallStore {
  get(userId: string): Promise<PublikInstallRecord | null>;
  set(userId: string, record: PublikInstallRecord): Promise<void>;
  delete(userId: string): Promise<void>;
}

/** For tests and local development only. */
export function memoryPublikInstallStore(): PublikInstallStore {
  const rows = new Map<string, PublikInstallRecord>();
  return {
    get: async (id) => {
      const row = rows.get(id);
      return row ? { ...row } : null;
    },
    set: async (id, record) => void rows.set(id, { ...record }),
    delete: async (id) => void rows.delete(id),
  };
}

export type PublikInstallConfig = {
  /** PUBLIK_APP_TOKEN, `pat_...`. */
  appToken: string;
  /** PUBLIK_INSTALL_SECRET, 32 or more characters, the same across deploys. */
  installSecret: string;
  appVersion?: string;
};

/** The server is missing PUBLIK_APP_TOKEN or PUBLIK_INSTALL_SECRET; publik stays off. */
export class PublikNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublikNotConfiguredError";
  }
}

/** Reads the two server values; null when either is missing, so publik stays an optional provider. */
export function publikInstallConfigFrom(
  source: Record<string, string | undefined>,
): PublikInstallConfig | null {
  const appToken = source.PUBLIK_APP_TOKEN?.trim() ?? "";
  const installSecret = source.PUBLIK_INSTALL_SECRET?.trim() ?? "";
  if (!appToken.startsWith("pat_") || installSecret.length < 32) return null;
  return { appToken, installSecret };
}

/** The person's install ID: a UUID v4 shape from HMAC-SHA256(secret, slug + user ID + generation). */
export function installIdFor(secret: string, userId: string, generation = 0): string {
  if (secret.length < 32)
    throw new PublikNotConfiguredError(
      "Set PUBLIK_INSTALL_SECRET on the server: 32 or more random characters.",
    );
  const h = createHmac("sha256", secret)
    .update(`${APP_SLUG}\n${userId}\n${generation}`)
    .digest("hex");
  const variant = "89ab"[Number.parseInt(h[16] ?? "0", 16) & 3];
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export type PublikUserState =
  | { state: "claimed"; installId: string }
  | { state: "sign_in"; signInUrl: string | null }
  | { state: "unreachable"; message: string };

type Deps = {
  config: PublikInstallConfig;
  store: PublikInstallStore;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

/** publik's JSON body, or an empty one for a page that is not JSON. */
async function jsonBody(response: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await response.json();
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

type Mint = { status: number; key: string | null; type: string | null; message: string | null };

/** One person's publik install: mint, sign-in state, key and usage counting. */
export class PublikInstalls {
  private readonly pending = new Map<string, Promise<PublikInstallRecord>>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly deps: Deps) {
    if (!deps.config.appToken.startsWith("pat_"))
      throw new PublikNotConfiguredError(
        "The server has no publik app token. Set PUBLIK_APP_TOKEN.",
      );
    installIdFor(deps.config.installSecret, "check");
    this.fetchImpl = deps.fetch ?? fetch;
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? ((ms) => abortableDelay(ms));
  }

  /** POST /installs for one install ID. The app token never leaves the server. */
  private async mint(installId: string): Promise<Mint> {
    let response: Response;
    let body: Record<string, unknown>;
    try {
      response = await this.fetchImpl(`${PUBLIK_API}/installs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        redirect: "error",
        signal: deadlineSignal(INSTALL_TIMEOUT_MS),
        body: JSON.stringify({
          app_token: this.deps.config.appToken,
          app_slug: APP_SLUG,
          app_version: this.deps.config.appVersion ?? APP_VERSION,
          os: "web",
          install_id: installId,
          disclosure_version: 1,
          dialects: ["chat_completions"],
        }),
      });
      body = await jsonBody(response);
    } catch {
      throw new PublikUnreachableError();
    }
    const error = (body.error ?? {}) as Record<string, unknown>;
    return {
      status: response.status,
      key: typeof body.key === "string" && body.key.startsWith("pk_") ? body.key : null,
      type: typeof error.type === "string" ? error.type : null,
      message: typeof error.message === "string" ? error.message : null,
    };
  }

  /**
   * One install for this person. publik shows a key only once: a replay (200) is another
   * request's mint or a lost record, so it waits for that record, then moves to the next generation.
   */
  private provision(userId: string, from: number): Promise<PublikInstallRecord> {
    const running = this.pending.get(userId);
    if (running) return running;
    const work = (async () => {
      for (let generation = from; generation < from + MAX_GENERATIONS; generation++) {
        const installId = installIdFor(this.deps.config.installSecret, userId, generation);
        const minted = await this.mint(installId);
        if (minted.status === 201 && minted.key) {
          const record: PublikInstallRecord = {
            installId,
            key: minted.key,
            generation,
            claimed: false,
            checkedAt: 0,
            seenAt: 0,
            eventAt: 0,
          };
          await this.deps.store.set(userId, record);
          return record;
        }
        if (minted.status === 200) {
          for (let i = 0; i < REPLAY_WAITS; i++) {
            await this.sleep(REPLAY_WAIT_MS);
            const stored = await this.deps.store.get(userId);
            if (stored?.installId === installId) return stored;
          }
          continue;
        }
        if (minted.type === "install_revoked") continue;
        if (minted.status === 401)
          throw new PublikNotConfiguredError("publik refused the server's app token.");
        if (minted.status === 408 || minted.status === 429 || minted.status >= 500)
          throw new PublikUnreachableError();
        throw new PublikUnreachableError(
          minted.message ?? `publik could not set up this person (${minted.status}).`,
        );
      }
      throw new PublikUnreachableError("publik could not set up this person.");
    })();
    this.pending.set(userId, work);
    return work.finally(() => this.pending.delete(userId));
  }

  /**
   * Where this person's publik connection stands. Called only when the person chooses publik:
   * ALLORA's own sign-in stays primary and nothing waits on this.
   */
  async ensureUser(userId: string): Promise<PublikUserState> {
    try {
      let record = (await this.deps.store.get(userId)) ?? (await this.provision(userId, 0));
      if (record.claimed && this.now() - record.checkedAt < CLAIMED_RECHECK_MS)
        return { state: "claimed", installId: record.installId };
      for (let fresh = 0; ; fresh++) {
        let answer: Awaited<ReturnType<typeof readPublikWallet>>;
        try {
          answer = await readPublikWallet(record.key, { fetch: this.fetchImpl, now: this.now() });
        } catch (error) {
          if (record.claimed && error instanceof PublikUnreachableError)
            return { state: "claimed", installId: record.installId };
          throw error;
        }
        if (answer.kind === "ended") {
          if (fresh > 0)
            return {
              state: "unreachable",
              message: answer.message ?? "publik ended this connection.",
            };
          await this.deps.store.delete(userId);
          record = await this.provision(userId, record.generation + 1);
          continue;
        }
        record = { ...record, claimed: answer.wallet.claimed, checkedAt: this.now() };
        await this.deps.store.set(userId, record);
        if (record.claimed) return { state: "claimed", installId: record.installId };
        return { state: "sign_in", signInUrl: answer.wallet.signInUrl };
      }
    } catch (error) {
      if (error instanceof PublikNotConfiguredError) throw error;
      const known = await this.knownRecord(userId);
      if (known?.claimed) return { state: "claimed", installId: known.installId };
      return {
        state: "unreachable",
        message: error instanceof Error ? error.message : new PublikUnreachableError().message,
      };
    }
  }

  /** The stored record, or null when the store itself cannot be read, so the fallback stays quiet. */
  private async knownRecord(userId: string): Promise<PublikInstallRecord | null> {
    try {
      return await this.deps.store.get(userId);
    } catch {
      return null;
    }
  }

  /** The person's publik key for server-side calls; null until they signed in. */
  async keyFor(userId: string): Promise<string | null> {
    const record = await this.deps.store.get(userId);
    return record?.claimed ? record.key : null;
  }

  /** Forget this person's publik install. Only the publik connection changes: chats, memory and settings stay. */
  async disconnect(userId: string): Promise<void> {
    await this.deps.store.delete(userId);
  }

  async setUsage(userId: string, on: boolean): Promise<void> {
    const record = await this.deps.store.get(userId);
    if (record) await this.deps.store.set(userId, { ...record, usageOff: !on });
  }

  /**
   * Usage counting (POST /telemetry) for a signed-in person: app_opened for a new visit, then
   * active_session every 30 minutes. Never throws, and sends nothing for a person who opted out.
   */
  async trackActive(userId: string, optedOutByEnv = false): Promise<void> {
    try {
      const record = await this.deps.store.get(userId);
      if (!record?.claimed || record.usageOff || optedOutByEnv) return;
      const now = this.now();
      const event =
        now - record.seenAt > TELEMETRY_INTERVAL_MS
          ? "app_opened"
          : now - record.eventAt >= TELEMETRY_INTERVAL_MS
            ? "active_session"
            : null;
      if (event || now - record.seenAt > 60_000)
        await this.deps.store.set(userId, {
          ...record,
          seenAt: now,
          eventAt: event ? now : record.eventAt,
        });
      if (!event) return;
      await this.fetchImpl(`${PUBLIK_API}/telemetry`, {
        method: "POST",
        redirect: "error",
        signal: deadlineSignal(TELEMETRY_TIMEOUT_MS),
        headers: { "content-type": "application/json", authorization: `Bearer ${record.key}` },
        body: JSON.stringify({
          v: 1,
          app: APP_SLUG,
          install_id: record.installId,
          event,
          app_version: (this.deps.config.appVersion ?? APP_VERSION).replace(/^v/i, ""),
          os: "web",
        }),
      });
    } catch {
      // Usage counting never breaks a request.
    }
  }
}

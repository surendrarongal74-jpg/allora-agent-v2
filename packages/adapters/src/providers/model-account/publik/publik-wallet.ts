// Adapted from AntiChat (https://github.com/fjenn/antichat-publik, MIT) src/publik/publik.ts
// `readWallet` and `PublikUnreachable`, and from publik's server module
// (https://publikhq.com/sdk/publik.server.ts.md). The money fields are read only to tell the
// account's state; what leaves this file is shares of use, never an amount.
import type { ModelAccountState, ModelAccountStatus } from "@rakazo/core";
import { ClientError, deadlineSignal, readBoundedJsonResponse, trialEnding } from "@rakazo/core";

export const PUBLIK_ORIGIN = "https://publikhq.com";
export const PUBLIK_API = `${PUBLIK_ORIGIN}/api/v1`;
const WALLET_TIMEOUT_MS = 15_000;
const MAX_WALLET_BYTES = 64 * 1024;
const UNREACHABLE = "publik is not reachable. Check your connection.";

/** No answer from publik: no connection, a timeout, a page that is not publik's JSON, 408, 429 or 5xx. */
export class PublikUnreachableError extends ClientError {
  constructor(message = UNREACHABLE) {
    super("SERVICE_UNAVAILABLE", message, "model_account_unreachable");
    this.name = "PublikUnreachableError";
  }
}

/** Only publik's own pages are ever handed to a page or opened. */
export function publikPage(url: unknown, path = "/"): string | null {
  if (typeof url !== "string" || /[\s\\]/.test(url)) return null;
  try {
    const parsed = new URL(url);
    return parsed.origin === PUBLIK_ORIGIN && parsed.pathname.startsWith(path) ? parsed.href : null;
  } catch {
    return null;
  }
}

/** `embed_url`, else `claim_url` with /claim/ made /embed/claim/: publik's sign-in shown inside the page. */
export function signInEmbedUrl(embed: unknown, claim: unknown): string | null {
  const fromClaim = typeof claim === "string" ? claim.replace("/claim/", "/embed/claim/") : null;
  return publikPage(embed, "/embed/claim/") ?? publikPage(fromClaim, "/embed/claim/");
}

/** The page to show over the app for a plan: `plan_embed_url` once signed in, else the sign-in, which offers plans too. */
export function planInsideUrl(
  source: { plan_embed_url?: unknown; embed_url?: unknown } | null | undefined,
): string | null {
  return (
    publikPage(source?.plan_embed_url, "/embed/plan/") ??
    publikPage(source?.embed_url, "/embed/claim/")
  );
}

type Json = Record<string, unknown>;
const record = (value: unknown): Json | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : undefined;
const percent = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null;
const micros = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

/** What GET /wallet tells about one key, with no amount of money in it. */
export type PublikWallet = {
  claimed: boolean;
  status: ModelAccountStatus;
  /** publik's sign-in page for this install while it is not signed in. Not a secret. */
  signInUrl: string | null;
  /** A link to add credit, opened only where no page can be shown inside the app. */
  topUpUrl: string | null;
  /** The plans page to show inside the app. Its ticket lasts 30 minutes: read it fresh, never store it. */
  planInsideUrl: string | null;
};

/**
 * The account's state from the documented wallet fields. publik has no field that names a trial:
 * an account with no plan and no pack still gets a share of use while its free trial runs (the share
 * and `resets_at` are null without a plan or trial), and starter, grant or advance money lets it
 * keep calling. With neither, the trial is over.
 */
export function publikAccountState(wallet: Json, now: number): ModelAccountState {
  if (wallet.claim_state !== "claimed") return "disconnected";
  const plan = record(wallet.plan);
  const planKind = plan?.kind;
  const paidPlan = planKind === "plan" && typeof plan?.id === "string" && plan.id !== "none";
  if (paidPlan || planKind === "pack" || micros(record(wallet.pack)?.remaining_micros) > 0)
    return "paid";
  const usedPercent = percent(wallet.used_percent);
  const resetsAt = text(wallet.resets_at);
  const ends = resetsAt ? Date.parse(resetsAt) : Number.NaN;
  const trialRunning =
    usedPercent !== null && usedPercent < 100 && (!Number.isFinite(ends) || ends > now);
  if (trialRunning)
    return trialEnding({ usedPercent, resetsAt }, now) ? "trial_ending" : "trial_active";
  if (micros(wallet.balance_micros) > 0) {
    const prepaidLeft = percent(wallet.prepaid_remaining_percent);
    return prepaidLeft !== null && prepaidLeft <= 10 ? "trial_ending" : "trial_active";
  }
  return "trial_expired";
}

/** The shares an app may show, from a wallet body. */
export function publikWalletFrom(wallet: Json, now: number): PublikWallet {
  const account = record(wallet.account);
  return {
    claimed: wallet.claim_state === "claimed",
    status: {
      state: publikAccountState(wallet, now),
      usedPercent: percent(wallet.used_percent),
      prepaidRemainingPercent: percent(wallet.prepaid_remaining_percent),
      resetsAt: text(wallet.resets_at),
      handle: text(account?.handle),
      strongestTierLocked: wallet.smart_locked === true,
    },
    signInUrl: signInEmbedUrl(wallet.embed_url, wallet.claim_url),
    topUpUrl: publikPage(wallet.top_up_url),
    planInsideUrl: planInsideUrl(wallet),
  };
}

export type PublikWalletAnswer =
  | { kind: "wallet"; wallet: PublikWallet }
  /** publik itself answered 401 or 403: the key is revoked or the install was signed out. */
  | { kind: "ended"; message: string | null };

/**
 * GET /wallet. A 401 or 403 ends the key only with publik's own JSON error, so a captive portal
 * never signs anyone out; everything else that is not a wallet is unreachable.
 */
export async function readPublikWallet(
  key: string,
  options: { fetch?: typeof fetch; signal?: AbortSignal; now?: number } = {},
): Promise<PublikWalletAnswer> {
  const fetchImpl = options.fetch ?? fetch;
  const signal = deadlineSignal(WALLET_TIMEOUT_MS, options.signal);
  let response: Response;
  let body: Json | undefined;
  try {
    response = await fetchImpl(`${PUBLIK_API}/wallet`, {
      headers: { authorization: `Bearer ${key}` },
      redirect: "error",
      signal,
    });
    body = record(await readBoundedJsonResponse<unknown>(response, MAX_WALLET_BYTES, signal));
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError" && options.signal?.aborted)
      throw error;
    throw new PublikUnreachableError();
  }
  const status = response.status;
  if (!body || status === 408 || status === 429 || status >= 500)
    throw new PublikUnreachableError();
  if (!response.ok) {
    const error = record(body.error);
    const known = typeof error?.type === "string" || typeof error?.message === "string";
    if ((status === 401 || status === 403) && known)
      return { kind: "ended", message: text(error?.message) };
    throw new PublikUnreachableError(text(error?.message) ?? UNREACHABLE);
  }
  if (typeof body.claim_state !== "string") throw new PublikUnreachableError();
  return { kind: "wallet", wallet: publikWalletFrom(body, options.now ?? Date.now()) };
}

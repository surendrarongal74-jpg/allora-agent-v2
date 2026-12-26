// Adapted from AntiChat (https://github.com/fjenn/antichat-publik, MIT) src/publik/publik.ts
// `topUpUrlFrom402`, extended with publik's documented usage headers and 429 types
// (https://publikhq.com/developers). The *_micros values are for logs and limits, not screens.
import { ClientError, parseRetryAfter } from "@rakazo/core";
import { planInsideUrl, publikPage } from "./publik-wallet.js";

/** What one metered call's headers say. Money stays in micros (millionths of a dollar). */
export type PublikCallUsage = {
  /** The model that served the call, which for a tier can differ from the one asked for. */
  model: string | null;
  requestId: string | null;
  /** What a call answered at once cost. */
  chargeMicros: number | null;
  /** The hold a streamed answer places; its final cost is read from the wallet later. */
  reservedMicros: number | null;
  /** Share of the plan period used after the call, 0 to 100, when the plan has a budget. */
  usedPercent: number | null;
  resetsAt: string | null;
};

const whole = (value: string | null): number | null => {
  if (value === null || !/^\d+$/.test(value.trim())) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
};

export function publikCallUsage(headers: Headers): PublikCallUsage {
  const used = whole(headers.get("x-publik-week-used"));
  const budget = whole(headers.get("x-publik-week-budget"));
  return {
    model: headers.get("x-publik-model"),
    requestId: headers.get("x-publik-request-id"),
    chargeMicros: whole(headers.get("x-publik-charge-micros")),
    reservedMicros: whole(headers.get("x-publik-reserved-micros")),
    usedPercent:
      used !== null && budget ? Math.min(100, Math.round((used / budget) * 1000) / 10) : null,
    resetsAt: headers.get("x-publik-week-resets-at"),
  };
}

type ErrorBody = {
  type?: unknown;
  message?: unknown;
  top_up_url?: unknown;
  plan_embed_url?: unknown;
  embed_url?: unknown;
  why?: unknown;
  features?: unknown;
};

function errorOf(body: unknown): ErrorBody {
  const error = (body as { error?: unknown } | null)?.error;
  return error && typeof error === "object" ? (error as ErrorBody) : {};
}

/**
 * publik cannot pay for the call (402): its message and exactly one way to fix it, shown inside
 * the app when publik gave a page for that, else a link.
 */
export class PublikPaymentRequiredError extends ClientError {
  readonly type: string | null;
  readonly insideUrl: string | null;
  readonly url: string | null;
  /** The app's reason for needing credit, shown above the message when publik sends it. */
  readonly why: string | null;
  readonly features: string[];

  constructor(body: unknown) {
    const error = errorOf(body);
    super(
      "FORBIDDEN",
      typeof error.message === "string" && error.message
        ? error.message
        : "Not enough publik API balance.",
      "model_account_payment_required",
    );
    this.name = "PublikPaymentRequiredError";
    this.type = typeof error.type === "string" ? error.type : null;
    this.insideUrl = planInsideUrl(error);
    this.url = this.insideUrl ? null : publikPage(error.top_up_url);
    this.why = typeof error.why === "string" ? error.why : null;
    this.features = Array.isArray(error.features)
      ? error.features.filter((item): item is string => typeof item === "string")
      : [];
  }
}

/** Too many calls a minute, the daily cap, or the plan budget is spent (429). */
export class PublikRateLimitedError extends ClientError {
  readonly type: string | null;
  readonly retryAfterMs: number | undefined;

  constructor(body: unknown, retryAfter: string | null, now = Date.now()) {
    const error = errorOf(body);
    super(
      "TOO_MANY_REQUESTS",
      typeof error.message === "string" && error.message
        ? error.message
        : "publik is limiting calls right now. Try again later.",
      "model_account_rate_limited",
    );
    this.name = "PublikRateLimitedError";
    this.type = typeof error.type === "string" ? error.type : null;
    this.retryAfterMs = parseRetryAfter(retryAfter, now);
  }

  /** The plan's budget or the daily cap is spent: waiting a minute does not help. */
  get spent(): boolean {
    return this.type === "week_budget_reached" || this.type === "daily_cap_reached";
  }
}

/** The domain error for a refused publik call, or null when the status is not one publik explains. */
export function publikCallError(
  status: number,
  body: unknown,
  headers: Headers,
  now = Date.now(),
): PublikPaymentRequiredError | PublikRateLimitedError | null {
  if (status === 402) return new PublikPaymentRequiredError(body);
  if (status === 429) return new PublikRateLimitedError(body, headers.get("retry-after"), now);
  return null;
}

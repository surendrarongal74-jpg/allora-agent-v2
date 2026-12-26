/**
 * Where a person's signed-in model account stands, as its provider reports it. A model account is
 * an optional provider connection the person signs in to instead of pasting a key; it never
 * replaces the app's own sign-in.
 */
export const MODEL_ACCOUNT_STATES = [
  "trial_active",
  "trial_ending",
  "trial_expired",
  "paid",
  "disconnected",
] as const;

export type ModelAccountState = (typeof MODEL_ACCOUNT_STATES)[number];

/** What the app may show about a model account: shares of use, never an amount of money. */
export type ModelAccountStatus = {
  state: ModelAccountState;
  /** Share of the plan or trial used this period, 0 to 100; null without a plan or trial. */
  usedPercent: number | null;
  /** Share left of prepaid money since the last top-up, 0 to 100; null when there never was any. */
  prepaidRemainingPercent: number | null;
  /** When the plan period or the trial ends, as an ISO time. */
  resetsAt: string | null;
  /** The account's public handle, when it has one. */
  handle: string | null;
  /** The provider's strongest tier needs a linked account that this one is not. */
  strongestTierLocked: boolean;
};

/** A trial counts as ending in its last day, or once this share of it or less is left. */
export const TRIAL_ENDING_MS = 24 * 60 * 60 * 1000;
export const TRIAL_ENDING_PERCENT_LEFT = 10;

/** Whether a running trial is about to end, from its reset time and the share used. */
export function trialEnding(
  status: Pick<ModelAccountStatus, "usedPercent" | "resetsAt">,
  now: number,
): boolean {
  const ends = status.resetsAt ? Date.parse(status.resetsAt) : Number.NaN;
  if (Number.isFinite(ends) && ends - now <= TRIAL_ENDING_MS) return true;
  return status.usedPercent !== null && 100 - status.usedPercent <= TRIAL_ENDING_PERCENT_LEFT;
}

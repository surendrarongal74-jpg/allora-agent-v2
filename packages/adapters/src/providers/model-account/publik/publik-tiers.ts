// New for ALLORA (AntiChat only ever asks for a tier, src/publik/publik.ts `MODELS`): the three
// ALLORA tiers over publik's tiers, and exact-model selection checked against the live list.
import type { PublikListedModel } from "./publik-catalog.js";

export type AlloraTierId = "fast" | "balanced" | "smart";

export type AlloraTier = {
  id: AlloraTierId;
  /** What ALLORA calls it. */
  label: string;
  /** The name publik is sent. */
  publikModel: "publik-fast" | "publik-balanced" | "publik-smart";
  purpose: string;
  /**
   * Bare names publik documents as answered by this tier. Shown for reference only and never sent:
   * publik maps them itself, and the mapping can change without notice.
   */
  documentedAliases: readonly string[];
};

export const ALLORA_TIERS: readonly AlloraTier[] = [
  {
    id: "fast",
    label: "ALLORA Fast",
    publikModel: "publik-fast",
    purpose: "Quick answers, classification and simple tasks.",
    documentedAliases: ["gpt-4o-mini", "claude-haiku-4-5"],
  },
  {
    id: "balanced",
    label: "ALLORA Balanced",
    publikModel: "publik-balanced",
    purpose: "General conversations, coding and everyday AI.",
    documentedAliases: ["gpt-4o", "claude-sonnet-4-6"],
  },
  {
    id: "smart",
    label: "ALLORA Smart",
    publikModel: "publik-smart",
    purpose: "Advanced reasoning and demanding tasks.",
    documentedAliases: ["claude-opus-5"],
  },
];

export type AlloraTierOffer = AlloraTier & {
  /** publik lists the tier for this key now. A tier is only offered when this is true. */
  enabled: boolean;
  /** Why an unlisted tier is off, in words for the selector. */
  reason: string | null;
  /** The model the tier answered with at listing time, from publik's `resolves_to`; it can change. */
  servedBy: string | null;
};

/** The ALLORA tiers, each enabled only when the live GET /models lists its publik tier. */
export function alloraTierOffers(
  listed: readonly PublikListedModel[],
  resolvesTo: ReadonlyMap<string, string> = new Map(),
): AlloraTierOffer[] {
  return ALLORA_TIERS.map((tier) => {
    const row = listed.find((model) => model.kind === "tier" && model.id === tier.publikModel);
    const enabled = row?.available === true;
    return {
      ...tier,
      enabled,
      reason: !row
        ? "publik does not list this tier for your account right now."
        : enabled
          ? null
          : "publik lists this tier as unavailable right now.",
      servedBy: resolvesTo.get(tier.publikModel) ?? null,
    };
  });
}

/** `resolves_to` for each listed id, read from the same GET /models body. */
export function publikResolvesTo(body: unknown): Map<string, string> {
  const rows = (body as { data?: unknown } | null)?.data;
  const map = new Map<string, string>();
  if (!Array.isArray(rows)) return map;
  for (const row of rows) {
    if (row && typeof row === "object") {
      const { id, resolves_to: target } = row as Record<string, unknown>;
      if (typeof id === "string" && typeof target === "string") map.set(id, target);
    }
  }
  return map;
}

export type PublikModelChoice =
  | { ok: true; model: string; kind: "tier" | "exact" }
  | { ok: false; reason: "not_listed" | "unavailable" | "fellows_only" | "alias" };

/**
 * Whether a person may pick this exact name now. Only names the live list carries are accepted,
 * so a model marketed as newer never shows up before publik serves it; bare aliases are refused
 * because publik would answer them with a tier's model, not the one named.
 */
export function choosePublikModel(
  listed: readonly PublikListedModel[],
  requested: string,
): PublikModelChoice {
  if (!requested.includes("/") && !requested.startsWith("publik-"))
    return { ok: false, reason: "alias" };
  const row = listed.find((model) => model.id === requested);
  if (!row) return { ok: false, reason: "not_listed" };
  if (row.fellowsOnly) return { ok: false, reason: "fellows_only" };
  if (!row.available) return { ok: false, reason: "unavailable" };
  return { ok: true, model: row.id, kind: row.kind };
}

/** The exact models, grouped by maker in the listed order, for the exact-model selector. */
export function exactModelsByVendor(
  listed: readonly PublikListedModel[],
): Array<{ vendor: string; models: PublikListedModel[] }> {
  const groups = new Map<string, PublikListedModel[]>();
  for (const model of listed) {
    if (model.kind !== "exact") continue;
    const vendor = model.vendor ?? "other";
    const group = groups.get(vendor) ?? [];
    group.push(model);
    groups.set(vendor, group);
  }
  return [...groups].map(([vendor, models]) => ({ vendor, models }));
}

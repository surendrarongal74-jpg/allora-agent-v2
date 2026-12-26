// Adapted from AntiChat (https://github.com/fjenn/antichat-publik, MIT) src/publik/cloud.ts
// `parseCloudModels` and `prettyModelName`: keeps the price and capabilities each row lists, and
// leaves unavailable and fellows-only rows marked instead of dropping them, so the selector can say why.
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import type { ListedModelDetails } from "../../../models/endpoints/listed-model-details.js";
import { listedModelDetails } from "../../../models/endpoints/listed-model-details.js";
import { PUBLIK_TIERS } from "../../../models/endpoints/publik-models.js";
import { PUBLIK_API, PublikUnreachableError } from "./publik-wallet.js";

const MODELS_TIMEOUT_MS = 15_000;
const MAX_MODELS_BYTES = 2 * 1024 * 1024;

/** A listed price, in US dollars per million tokens. */
export type PublikModelPrice = { inputPerMillionUsd: number; outputPerMillionUsd: number | null };

export type PublikListedModel = {
  /** The name publik is sent: a tier or an exact `vendor/model` name. */
  id: string;
  kind: "tier" | "exact";
  /** Who makes it, for exact names: the part before the slash. */
  vendor: string | null;
  name: string;
  /** publik serves it to this key now. */
  available: boolean;
  /** Only publik's named fellows can call it. */
  fellowsOnly: boolean;
  price: PublikModelPrice | null;
  details: ListedModelDetails;
};

/** "anthropic/claude-sonnet-4-6" → "Claude Sonnet 4.6". */
export function prettyModelName(id: string): string {
  const bare = id.slice(id.indexOf("/") + 1);
  const words: string[] = [];
  for (const part of bare.split("-").filter(Boolean)) {
    const last = words.at(-1);
    if (/^\d+(\.\d+)?$/.test(part) && last && /^\d+(\.\d+)?$/.test(last))
      words[words.length - 1] = `${last}.${part}`;
    else words.push(part);
  }
  return words
    .map((word) => (/^\d/.test(word) ? word : word[0]?.toUpperCase() + word.slice(1)))
    .join(" ");
}

type Row = Record<string, unknown>;
const finite = (value: unknown): number | null => {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

/**
 * The price a row lists. publik documents a price per 1M tokens on every exact name but not its
 * field, so this reads the two shapes compatible lists use: dollars per million under
 * `pricing.input`/`pricing.output`, or dollars per token under `pricing.prompt`/`pricing.completion`.
 * A row with neither shows no price rather than a guessed one.
 */
export function listedPrice(row: Row): PublikModelPrice | null {
  const pricing = row.pricing;
  if (!pricing || typeof pricing !== "object") return null;
  const listed = pricing as Row;
  const perMillion = finite(listed.input);
  if (perMillion !== null)
    return { inputPerMillionUsd: perMillion, outputPerMillionUsd: finite(listed.output) };
  const perToken = finite(listed.prompt);
  if (perToken === null) return null;
  const output = finite(listed.completion);
  return {
    inputPerMillionUsd: perToken * 1_000_000,
    outputPerMillionUsd: output === null ? null : output * 1_000_000,
  };
}

/**
 * GET /models → the tiers publik lists, then every exact `vendor/model` name in the listed order.
 * Bare names (aliases of the tiers, such as `gpt-4o`) are never offered: publik answers them with a
 * tier's model, so the name shown would not be the model that answers.
 */
export function parsePublikModels(body: unknown): PublikListedModel[] {
  const rows = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(rows)) return [];
  const byId = new Map<string, Row>();
  for (const raw of rows) {
    if (raw && typeof raw === "object" && typeof (raw as Row).id === "string")
      byId.set((raw as Row).id as string, raw as Row);
  }
  const tiers: PublikListedModel[] = PUBLIK_TIERS.filter((id) => byId.has(id)).map((id) => ({
    id,
    kind: "tier",
    vendor: null,
    name: prettyModelName(id),
    available: byId.get(id)?.available !== false,
    fellowsOnly: false,
    price: null,
    details: listedModelDetails(byId.get(id)),
  }));
  const exact: PublikListedModel[] = [];
  for (const [id, row] of byId) {
    if (!id.includes("/") || (row.kind !== undefined && row.kind !== "pinned")) continue;
    exact.push({
      id,
      kind: "exact",
      vendor: id.split("/")[0] ?? null,
      name: prettyModelName(id),
      available: row.available === true,
      fellowsOnly: row.fellows_only === true,
      price: listedPrice(row),
      details: listedModelDetails(row),
    });
  }
  return [...tiers, ...exact];
}

/** GET /models with the person's key. */
export async function readPublikModels(
  key: string,
  options: { fetch?: typeof fetch; signal?: AbortSignal } = {},
): Promise<PublikListedModel[]> {
  const fetchImpl = options.fetch ?? fetch;
  const signal = deadlineSignal(MODELS_TIMEOUT_MS, options.signal);
  let response: Response;
  let body: unknown;
  try {
    response = await fetchImpl(`${PUBLIK_API}/models`, {
      headers: { authorization: `Bearer ${key}` },
      redirect: "error",
      signal,
    });
    body = await readBoundedJsonResponse<unknown>(response, MAX_MODELS_BYTES, signal);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError" && options.signal?.aborted)
      throw error;
    throw new PublikUnreachableError();
  }
  if (!response.ok) throw new PublikUnreachableError();
  return parsePublikModels(body);
}

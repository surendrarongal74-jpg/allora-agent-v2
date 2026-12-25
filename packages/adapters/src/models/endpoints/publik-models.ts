/** publik's model list: https://publikhq.com/developers#models */
export const PUBLIK_HOST = "publikhq.com";

/** publik's tiers, its default first; the model behind each one can change without notice. */
export const PUBLIK_TIERS = ["publik-balanced", "publik-fast", "publik-smart"] as const;

const isTier = (id: string): boolean => (PUBLIK_TIERS as readonly string[]).includes(id);

/**
 * The names publik serves as the model they name: its tiers, then exact `vendor/model` names in
 * the order listed. publik answers any other bare name, such as `gpt-4o`, with a tier's model, so
 * offering one would pick a different model than the one shown.
 */
export function publikOfferedModels(ids: readonly string[]): string[] {
  const tiers = PUBLIK_TIERS.filter((tier) => ids.includes(tier));
  return [...tiers, ...ids.filter((id) => !isTier(id) && id.includes("/"))];
}

/** The list a host's models are offered from: publik's narrowed to what it serves as named. */
export function offeredModels(hostname: string, ids: readonly string[]): string[] {
  return hostname === PUBLIK_HOST ? publikOfferedModels(ids) : [...ids];
}

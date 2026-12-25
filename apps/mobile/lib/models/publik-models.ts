/**
 * publik's model catalogue contains both tier aliases and compatibility aliases.
 * Only show the tier names and exact vendor/model IDs; bare aliases can resolve
 * to a different tier than the name suggests.
 */
export function offeredPublikModelIds(body: unknown): string[] {
  if (!body || typeof body !== "object") return [];
  const record = body as Record<string, unknown>;
  const entries = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : [];
  const ids = entries.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const model = entry as { id?: unknown; available?: unknown };
    if (typeof model.id !== "string" || !model.id.trim() || model.available === false) return [];
    return [model.id.trim()];
  });
  const tiers = ["publik-balanced", "publik-fast", "publik-smart"].filter((id) =>
    ids.includes(id),
  );
  const exact = ids.filter((id) => id.includes("/"));
  return [...new Set([...tiers, ...exact])].slice(0, 500);
}

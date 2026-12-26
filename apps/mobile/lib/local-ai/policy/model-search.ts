import type { CatalogModel } from "../catalog/catalog-types";

/**
 * Search over the on-device model catalogue for the model store. AntiChat's store lists every model
 * without a search field, so this is new: it matches what the store already shows (name, family, size,
 * summary, licence, languages and what the model can do) and never invents a field the catalogue lacks.
 */

export type ModelSearchFilter = {
  /** Only models that can do all of these, as the catalogue states them. */
  capabilities?: ("tools" | "vision" | "thinking")[];
  /** Only models with an open-source licence. */
  openSourceOnly?: boolean;
  /** A BCP 47 language the model's card says it supports, such as "hi" or "pt-BR". */
  language?: string;
};

const CAPABILITY_WORDS: Record<"tools" | "vision" | "thinking", string[]> = {
  tools: ["tools", "tool", "function", "functions"],
  vision: ["vision", "image", "images", "photo", "photos"],
  thinking: ["thinking", "reasoning", "think"],
};

const normalise = (text: string): string =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");

function haystack(model: CatalogModel): string {
  const capabilities = (Object.keys(CAPABILITY_WORDS) as (keyof typeof CAPABILITY_WORDS)[])
    .filter((key) => model.capabilities[key])
    .flatMap((key) => CAPABILITY_WORDS[key]);
  return normalise(
    [
      model.id,
      model.displayName,
      model.family,
      model.params,
      model.summary,
      model.licence.name,
      model.licence.id,
      model.weights.quant,
      ...(model.languages ?? []),
      ...capabilities,
    ].join(" "),
  );
}

const speaks = (model: CatalogModel, language: string): boolean => {
  const wanted = language.toLowerCase().split("-")[0];
  return (model.languages ?? []).some((tag) => tag.toLowerCase().split("-")[0] === wanted);
};

/**
 * The models whose text holds every word of `query`, in catalogue order, narrowed by `filter`. An empty
 * query returns every model the filter keeps.
 */
export function searchModels(
  models: readonly CatalogModel[],
  query: string,
  filter: ModelSearchFilter = {},
): CatalogModel[] {
  const words = normalise(query).split(/\s+/).filter(Boolean);
  return models.filter((model) => {
    if (filter.openSourceOnly && !model.licence.openSource) return false;
    if (filter.capabilities?.some((key) => !model.capabilities[key])) return false;
    if (filter.language && !speaks(model, filter.language)) return false;
    if (words.length === 0) return true;
    const text = haystack(model);
    return words.every((word) => text.includes(word));
  });
}

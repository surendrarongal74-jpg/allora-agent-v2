import type { CatalogModel } from "../catalog/catalog-types";

/** What a local model can be asked to do on this phone. */
export type LocalModelCapabilities = {
  text: true;
  /** Writes its thinking before the answer. */
  reasoning: boolean;
  /** A model trained for code, not a general model that can also write some. */
  coding: boolean;
  contextTokens: number;
  /** Off until tool calls have a permission system on the phone. */
  toolCalling: false;
  /** The projector file images need is not downloaded on the phone. */
  vision: false;
  /** Only the languages the catalogue states; empty when it states none. */
  languages: readonly string[];
};

const CODER = /(^|[-.])coder([-.]|$)/;

const isCoderModel = (model: CatalogModel): boolean =>
  CODER.test(model.family) || CODER.test(model.id);

/** `contextTokens` is the size the model was loaded with; before loading, the catalogue's default. */
export function capabilitiesOf(
  model: CatalogModel,
  contextTokens: number = model.context.default,
): LocalModelCapabilities {
  return {
    text: true,
    reasoning: model.capabilities.thinking,
    coding: isCoderModel(model),
    contextTokens,
    toolCalling: false,
    vision: false,
    languages: model.languages ?? [],
  };
}

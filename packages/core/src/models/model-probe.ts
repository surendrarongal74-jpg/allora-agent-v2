import type { CompatibleEndpointPreset, ModelApiProtocol, ModelHeaderRow } from "@rakazo/contracts";
import {
  ModelHeaderRowsSchema,
  modelHeadersInput,
  normalizeOpenAiCompatibleBaseUrl,
  savedCompatibleEndpointMatches,
} from "@rakazo/contracts";

export const MODEL_DISCOVERY_DELAY_MS = 450;

export function isUnlistedCompatibleModel(modelId: string, models: readonly string[]): boolean {
  const id = modelId.trim();
  return Boolean(id && models.length && !models.includes(id));
}

/** A model the server lists but has not opened yet; every request to it fails until it opens. */
export function isUnavailableCompatibleModel(
  modelId: string,
  unavailable: readonly string[],
): boolean {
  return unavailable.includes(modelId.trim());
}

/** publik's tiers, each named for how it answers; the model behind one can change. */
const PUBLIK_TIERS = {
  "publik-fast": "fast",
  "publik-balanced": "balanced",
  "publik-smart": "smart",
} as const;

export type PublikTier = (typeof PUBLIK_TIERS)[keyof typeof PUBLIK_TIERS];

/** Which publik tier a model id is, for showing it beside the id; never in place of it. */
export function publikTier(modelId: string): PublikTier | undefined {
  return Object.hasOwn(PUBLIK_TIERS, modelId)
    ? PUBLIK_TIERS[modelId as keyof typeof PUBLIK_TIERS]
    : undefined;
}

/** A key can survive an edit only when it still targets the same endpoint. */
export function sameCompatibleModelEndpoint(previous: string, next: string): boolean {
  if (previous.trim() === next.trim()) return true;
  try {
    return savedCompatibleEndpointMatches(next, normalizeOpenAiCompatibleBaseUrl(previous));
  } catch {
    return false;
  }
}

/** Once the endpoint has enough information, schedule discovery for this exact configuration. */
export function compatibleModelDiscovery(input: {
  baseUrl: string;
  apiKey: string;
  apiProtocol: ModelApiProtocol;
  headerRows: ModelHeaderRow[] | null;
  preset?: CompatibleEndpointPreset;
  credential?: { id: string; hasKey: boolean; baseUrl?: string };
}) {
  const { preset, credential, headerRows, apiProtocol } = input;
  if (headerRows !== null && !ModelHeaderRowsSchema.safeParse(headerRows).success) return null;
  const apiKey = preset?.publicModels ? undefined : input.apiKey.trim() || undefined;
  const saved = savedCompatibleEndpointMatches(input.baseUrl, credential?.baseUrl)
    ? credential
    : undefined;
  if (preset && !preset.publicModels && !apiKey && !saved?.hasKey) return null;
  try {
    return {
      baseUrl: normalizeOpenAiCompatibleBaseUrl(input.baseUrl),
      apiKey,
      apiProtocol,
      headers: modelHeadersInput(headerRows),
      credentialId: preset?.publicModels ? undefined : saved?.id,
    };
  } catch {
    return null;
  }
}

export type ModelProbeState = {
  models: string[];
  /** Listed by the server but not open yet. */
  unavailable: string[];
  baseUrl: string | null;
  probing: boolean;
};

export const initialModelProbeState: ModelProbeState = {
  models: [],
  unavailable: [],
  baseUrl: null,
  probing: false,
};

/** Keep only the latest probe, including when its connection changes or its screen closes. */
export function createModelProbe(onChange: (state: ModelProbeState) => void) {
  let revision = 0;
  return {
    invalidate() {
      revision += 1;
    },
    reset() {
      revision += 1;
      onChange(initialModelProbeState);
    },
    async probe(options: {
      baseUrl: string;
      apiKey: string;
      request: (input: {
        baseUrl: string;
        apiKey?: string;
      }) => Promise<{ models: string[]; unavailable?: string[] }>;
      onSuccess: (models: string[]) => void;
      onError: (error: unknown) => void;
    }) {
      const baseUrl = options.baseUrl.trim();
      if (!baseUrl) return;
      const requestRevision = ++revision;
      onChange({ models: [], unavailable: [], baseUrl: null, probing: true });
      try {
        const { models, unavailable = [] } = await options.request({
          baseUrl,
          apiKey: options.apiKey.trim() || undefined,
        });
        if (requestRevision !== revision) return;
        onChange({ models, unavailable, baseUrl, probing: false });
        options.onSuccess(models);
      } catch (error) {
        if (requestRevision !== revision) return;
        onChange(initialModelProbeState);
        options.onError(error);
      }
    },
  };
}

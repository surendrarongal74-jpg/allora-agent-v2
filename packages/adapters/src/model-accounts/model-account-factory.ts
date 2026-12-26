import { PublikModelAccountProvider } from "../providers/model-account/publik/publik-account.js";
import type { PublikInstallStore } from "../providers/model-account/publik/publik-install.js";
import { publikInstallConfigFrom } from "../providers/model-account/publik/publik-install.js";
import type { ModelAccountProvider } from "./model-account-provider.js";

/** DO_NOT_TRACK or PUBLIK_TELEMETRY=0/false/off turns publik usage counting off server-wide. */
export function usageOptOutFrom(source: Record<string, string | undefined>): boolean {
  const dnt = (source.DO_NOT_TRACK ?? "").trim().toLowerCase();
  if (dnt !== "" && dnt !== "0" && dnt !== "false") return true;
  return ["0", "false", "off"].includes((source.PUBLIK_TELEMETRY ?? "").trim().toLowerCase());
}

/**
 * publik sign-in when the server has PUBLIK_APP_TOKEN and PUBLIK_INSTALL_SECRET, else null so the
 * API still boots and people connect publik with their own key, as before.
 */
export function createModelAccountProvider(
  source: Record<string, string | undefined>,
  deps: { store: PublikInstallStore; fetch?: typeof fetch },
): ModelAccountProvider | null {
  const config = publikInstallConfigFrom(source);
  if (!config) return null;
  return new PublikModelAccountProvider({
    config,
    store: deps.store,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    usageOptOut: usageOptOutFrom(source),
  });
}

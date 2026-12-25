/**
 * Optional Sign in with publik for ALLORA's Expo client.
 *
 * Adapted from the MIT-licensed publik integration in fjenn/antichat-publik:
 * https://github.com/fjenn/antichat-publik/tree/main/src/publik
 * See the upstream MIT licence before redistributing substantial copied code.
 *
 * Unlike AntiChat's mandatory first-run gate, ALLORA invokes this only when
 * the signed-in ALLORA user explicitly chooses "Sign in with publik".
 */
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@rakazo/contracts";
import * as Application from "expo-application";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";
import { rpc } from "../api/api";

const PUBLIK_ORIGIN = "https://publikhq.com";
const PUBLIK_BASE_URL = `${PUBLIK_ORIGIN}/api/v1`;
const APP_SLUG = "allora";
const APP_TOKEN = (process.env.EXPO_PUBLIC_PUBLIK_APP_TOKEN ?? "").trim();
const REQUEST_TIMEOUT_MS = 15_000;
const CLAIM_POLL_MS = 3_000;
const CLAIM_TIMEOUT_MS = 10 * 60_000;
const MAX_MODEL_IDS = 500;

type PublikWallet = {
  claim_state?: unknown;
  claim_url?: unknown;
  embed_url?: unknown;
  account?: { handle?: unknown } | null;
  plan?: { kind?: unknown; label?: unknown } | null;
  balance_micros?: unknown;
  top_up_url?: unknown;
};

type PendingInstall = {
  key: string;
  installId: string;
  claimUrl: string | null;
};

type Rpc = typeof rpc;

function secureKey(userId: string, suffix: string): string {
  return `allora.publik.${encodeURIComponent(userId)}.${suffix}`;
}

/** Install IDs identify an installation; they are not authentication secrets. */
function newInstallId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    return cryptoApi.randomUUID().toLowerCase();
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

function safePublikUrl(value: unknown, pathPrefix: string): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.origin !== PUBLIK_ORIGIN ||
      !url.pathname.startsWith(pathPrefix) ||
      /[\\s\\\\]/.test(value)
    ) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function inAppClaimUrl(claimUrl: string): string {
  const url = new URL(claimUrl);
  url.searchParams.set("in_app", "1");
  return url.toString();
}

async function fetchPublikJson(
  path: string,
  init: RequestInit = {},
): Promise<{ response: Response; body: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${PUBLIK_ORIGIN}${path}`, {
      ...init,
      signal: controller.signal,
    });
    const body = await response.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new Error("publik returned an unreadable response.");
    }
    return { response, body: body as Record<string, unknown> };
  } finally {
    clearTimeout(timer);
  }
}

async function loadPending(userId: string): Promise<PendingInstall | null> {
  try {
    const raw = await SecureStore.getItemAsync(secureKey(userId, "pending"));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<PendingInstall>;
    if (
      typeof value.key === "string" &&
      value.key.startsWith("pk_") &&
      typeof value.installId === "string"
    ) {
      return {
        key: value.key,
        installId: value.installId,
        claimUrl: safePublikUrl(value.claimUrl, "/claim/"),
      };
    }
  } catch {
    // A corrupt or inaccessible pending record is treated as absent.
  }
  return null;
}

async function savePending(userId: string, value: PendingInstall): Promise<void> {
  await SecureStore.setItemAsync(secureKey(userId, "pending"), JSON.stringify(value));
}

async function provision(userId: string): Promise<PendingInstall> {
  if (!APP_TOKEN.startsWith("pat_")) {
    throw new Error(
      "Sign in with publik is not configured for this ALLORA build. The developer must set EXPO_PUBLIC_PUBLIK_APP_TOKEN.",
    );
  }

  const idKey = secureKey(userId, "install-id");
  let installId = (await SecureStore.getItemAsync(idKey)) ?? newInstallId();

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { response, body } = await fetchPublikJson("/api/v1/installs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        app_token: APP_TOKEN,
        app_slug: APP_SLUG,
        app_version: Application.nativeApplicationVersion ?? "0.0.0",
        os: Platform.OS === "ios" ? "ios" : "android",
        os_version: String(Platform.Version).slice(0, 32),
        device_name: Platform.OS === "ios" ? "iPhone" : "Android device",
        install_id: installId,
        disclosure_version: 1,
        dialects: ["chat_completions"],
      }),
    });

    if (
      response.status === 201 &&
      typeof body.key === "string" &&
      body.key.startsWith("pk_")
    ) {
      const pending: PendingInstall = {
        key: body.key,
        installId:
          typeof body.install_id === "string" ? body.install_id : installId,
        claimUrl: safePublikUrl(body.claim_url, "/claim/"),
      };
      await SecureStore.setItemAsync(idKey, pending.installId);
      await savePending(userId, pending);
      return pending;
    }

    const error = body.error as { type?: unknown; message?: unknown } | undefined;
    if (response.status === 200 || error?.type === "install_revoked") {
      installId = newInstallId();
      continue;
    }
    if (response.status === 401) throw new Error("publik rejected the ALLORA app token.");
    if (response.status === 429) throw new Error("publik is temporarily limiting new installations. Try again later.");
    throw new Error(
      typeof error?.message === "string"
        ? error.message
        : `publik could not register this installation (${response.status}).`,
    );
  }
  throw new Error("publik could not register this installation. Please retry.");
}

async function readWallet(key: string): Promise<PublikWallet> {
  const { response, body } = await fetchPublikJson("/api/v1/wallet", {
    headers: { authorization: `Bearer ${key}` },
  });
  if (!response.ok) {
    const error = body.error as { message?: unknown } | undefined;
    throw new Error(
      typeof error?.message === "string"
        ? error.message
        : `publik account check failed (${response.status}).`,
    );
  }
  if (typeof body.claim_state !== "string") {
    throw new Error("publik returned an invalid account status.");
  }
  return body as PublikWallet;
}

async function waitUntilClaimed(
  pending: PendingInstall,
): Promise<PublikWallet> {
  let wallet = await readWallet(pending.key);
  if (wallet.claim_state === "claimed") return wallet;

  const claimUrl =
    safePublikUrl(wallet.claim_url, "/claim/") ?? pending.claimUrl;
  if (!claimUrl) {
    throw new Error("publik did not provide a valid account sign-in link.");
  }

  // The user explicitly initiated this action. Open only publik's claim page.
  await WebBrowser.openBrowserAsync(inAppClaimUrl(claimUrl));

  const deadline = Date.now() + CLAIM_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, CLAIM_POLL_MS));
    wallet = await readWallet(pending.key);
    if (wallet.claim_state === "claimed") return wallet;
  }
  throw new Error("Sign-in was not completed. You can retry from ALLORA → Settings → Models.");
}

export function offeredPublikModelIds(body: Record<string, unknown>): string[] {
  const entries = Array.isArray(body.data)
    ? body.data
    : Array.isArray(body.models)
      ? body.models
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
  // publik bare compatibility aliases can resolve to a tier rather than the named model.
  const exact = ids.filter((id) => id.includes("/"));
  return [...new Set([...tiers, ...exact])].slice(0, MAX_MODEL_IDS);
}

async function discoverModels(key: string): Promise<string[]> {
  const { response, body } = await fetchPublikJson("/api/v1/models", {
    headers: { authorization: `Bearer ${key}` },
  });
  if (!response.ok) {
    throw new Error(`Could not read publik's model catalogue (${response.status}).`);
  }
  const models = offeredPublikModelIds(body);
  if (models.length === 0) throw new Error("publik did not return any currently available models.");
  return models;
}

/**
 * Provision or resume this ALLORA user's publik installation, complete the
 * optional claim flow, then save the resulting key through ALLORA's existing
 * encrypted model-credential RPC. No Firebase/ALLORA identity is changed.
 */
export async function connectPublikAccount(
  userId: string,
  call: Rpc = rpc,
): Promise<void> {
  if (!userId.trim()) throw new Error("Sign in to ALLORA before connecting publik.");

  let pending = await loadPending(userId);
  if (!pending) pending = await provision(userId);

  await waitUntilClaimed(pending);
  const modelIds = await discoverModels(pending.key);
  const modelId =
    modelIds.find((id) => id === "publik-balanced") ??
    modelIds.find((id) => id === "publik-fast") ??
    modelIds[0];

  await call(
    "models/connect",
    {
      provider: OPENAI_COMPATIBLE_PROVIDER_ID,
      apiKey: pending.key,
      baseUrl: PUBLIK_BASE_URL,
      apiProtocol: "chat-completions",
      label: "publik",
      credentialId: null,
      modelId,
      enabledModelIds: modelIds,
      makeDefault: false,
    },
    { timeoutMs: 60_000 },
  );

  // The server has now encrypted and saved the credential for this ALLORA user.
  await SecureStore.deleteItemAsync(secureKey(userId, "pending")).catch(() => undefined);
}

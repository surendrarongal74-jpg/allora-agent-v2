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
import { openPublikSignIn } from "../../components/models/publik-sign-in";
import { Platform } from "react-native";
import { rpc } from "../api/api";
import { offeredPublikModelIds } from "./publik-models";

const PUBLIK_ORIGIN = "https://publikhq.com";
const PUBLIK_BASE_URL = `${PUBLIK_ORIGIN}/api/v1`;
const APP_SLUG = (process.env.EXPO_PUBLIC_PUBLIK_APP_SLUG ?? "").trim();
const APP_TOKEN = (process.env.EXPO_PUBLIC_PUBLIK_APP_TOKEN ?? "").trim();
const REQUEST_TIMEOUT_MS = 15_000;
const CLAIM_POLL_MS = 3_000;
const CLAIM_TIMEOUT_MS = 10 * 60_000;

export type PublikWallet = {
  claim_state?: unknown;
  claim_url?: unknown;
  embed_url?: unknown;
  account?: { handle?: unknown } | null;
  plan?: { kind?: unknown; label?: unknown } | null;
  week?: { used_micros?: unknown; budget_micros?: unknown; resets_at?: unknown } | null;
  starter?: { remaining_micros?: unknown; expires_at?: unknown } | null;
  balance_micros?: unknown;
  used_percent?: unknown;
  remaining_percent?: unknown;
  resets_at?: unknown;
  ai_providers?: unknown;
  smart_locked?: unknown;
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
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function isInstallId(value: string | null): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/**
 * A lowercase RFC 4122 v4 UUID, which publik requires for install_id. Hermes on Android has no
 * crypto.randomUUID, so build one from getRandomValues when present, else from Math.random.
 */
function newInstallId(): string {
  const cryptoApi = globalThis.crypto as
    | { randomUUID?: () => string; getRandomValues?: (array: Uint8Array) => Uint8Array }
    | undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    const id = cryptoApi.randomUUID().toLowerCase();
    if (isInstallId(id)) return id;
  }
  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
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

function safePublikClaimUrl(value: unknown): string | null {
  return safePublikUrl(value, "/claim/") ?? safePublikUrl(value, "/embed/claim/");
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
        claimUrl: safePublikClaimUrl(value.claimUrl),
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
  if (!APP_TOKEN.startsWith("pat_") || !APP_SLUG) {
    throw new Error(
      "Sign in with publik is not configured for this ALLORA build. The developer must set EXPO_PUBLIC_PUBLIK_APP_TOKEN and EXPO_PUBLIC_PUBLIK_APP_SLUG.",
    );
  }

  const idKey = secureKey(userId, "install-id");
  // Earlier builds could save an install id that is not a UUID; publik refuses those.
  const savedInstallId = await SecureStore.getItemAsync(idKey);
  let installId = isInstallId(savedInstallId) ? savedInstallId : newInstallId();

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
        claimUrl: safePublikClaimUrl(body.claim_url) ?? safePublikClaimUrl(body.embed_url),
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
    safePublikClaimUrl(wallet.claim_url) ??
    safePublikClaimUrl(wallet.embed_url) ??
    pending.claimUrl;
  if (!claimUrl) {
    throw new Error("publik did not provide a valid account sign-in link.");
  }

  // The user explicitly initiated this action. Open only publik's claim page.
  const signIn = await openPublikSignIn(inAppClaimUrl(claimUrl));
  if (signIn !== "done") {
    throw new Error("Sign-in was closed before publik confirmed the account.");
  }

  const deadline = Date.now() + CLAIM_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, CLAIM_POLL_MS));
    wallet = await readWallet(pending.key);
    if (wallet.claim_state === "claimed") return wallet;
  }
  throw new Error("Sign-in was not completed. You can retry from ALLORA → Settings → Models.");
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
  // Keep a device-protected copy for the account usage and expiry panel.
  await SecureStore.setItemAsync(secureKey(userId, "connected"), pending.key).catch(() => undefined);
  await SecureStore.deleteItemAsync(secureKey(userId, "pending")).catch(() => undefined);
}


/** Read wallet state without exposing the key to UI components. */
export async function readPublikWalletForUser(userId: string): Promise<PublikWallet | null> {
  if (!userId.trim()) return null;
  const key = await SecureStore.getItemAsync(secureKey(userId, "connected")).catch(() => null);
  if (!key) return null;
  return readWallet(key);
}

/** Remove the local publik key copy; the server connection is managed separately. */
export async function clearPublikAccountKey(userId: string): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(secureKey(userId, "connected")).catch(() => undefined),
    SecureStore.deleteItemAsync(secureKey(userId, "pending")).catch(() => undefined),
  ]);
}

/** Only allow top-up links that remain on publik's HTTPS origin. */
export function safePublikTopUpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === PUBLIK_ORIGIN ? url.toString() : null;
  } catch {
    return null;
  }
}

import type { AdapterContext, ArtifactStore } from "@rakazo/adapter-kit";
import type { SiteFile, SiteShareRecord } from "@rakazo/adapters";
import { isSiteToken, SITE_PATH_PREFIX, SITE_SHARE_KIND, siteShareKey } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import type { Context, Hono } from "hono";
import { throttleKey, windowCounter } from "../http/window-counter.js";

const MINUTE_MS = 60_000;
/** A site loads its page plus scripts, styles, fonts and images, so the limit allows bursts. */
const READS_PER_IP_PER_MINUTE = 600;

/**
 * A published site is code the agent wrote, served from the app's own origin. The sandbox
 * policy gives it an opaque origin (no allow-same-origin), so its scripts can never read the
 * app's cookies, storage or API as the signed-in viewer.
 */
export const SITE_CONTENT_SECURITY_POLICY = "sandbox allow-scripts allow-forms allow-popups";

const BASE_HEADERS = {
  "content-security-policy": SITE_CONTENT_SECURITY_POLICY,
  "access-control-allow-origin": "*",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
};

export interface PublishedSite {
  spaceId: string;
  userId: string;
  record: SiteShareRecord;
}

/** The published site a token opens, or null for every token that opens none. */
export async function readPublishedSite(
  prisma: PrismaClient,
  token: string,
): Promise<PublishedSite | null> {
  if (!isSiteToken(token)) return null;
  const effect = await runAsSystem("site share link", () =>
    prisma.externalEffect.findUnique({
      where: { idempotencyKey: siteShareKey(token) },
      select: { kind: true, status: true, spaceId: true, request: true, result: true },
    }),
  );
  if (!effect || effect.kind !== SITE_SHARE_KIND || effect.status !== "published") return null;
  const record = effect.result as unknown as SiteShareRecord | null;
  if (!record || record.token !== token || typeof record.files !== "object") return null;
  const request = (effect.request ?? {}) as { userId?: unknown };
  return {
    spaceId: effect.spaceId,
    userId: typeof request.userId === "string" ? request.userId : "",
    record,
  };
}

export type SiteLookup =
  | { kind: "file"; path: string; file: SiteFile }
  | { kind: "redirect"; location: string }
  | { kind: "missing" };

/**
 * Which stored file a request path inside a site opens. A folder opens its index.html, a folder
 * named without its trailing slash redirects to it so relative links resolve, and a route with
 * no file extension falls back to the top index.html for single-page apps.
 */
export function lookupSiteFile(files: Record<string, SiteFile>, rawPath: string): SiteLookup {
  let path: string;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    return { kind: "missing" };
  }
  const parts = path.split("/");
  if (
    parts.some(
      (part) => part === ".." || part === "." || part.includes("\\") || part.includes("\0"),
    )
  )
    return { kind: "missing" };
  const clean = parts.filter(Boolean).join("/");
  const own = (key: string) => (Object.hasOwn(files, key) ? files[key] : undefined);
  const isFolder = path === "" || path.endsWith("/");
  if (isFolder) {
    const key = clean ? `${clean}/index.html` : "index.html";
    const file = own(key);
    if (file) return { kind: "file", path: key, file };
  } else {
    const file = own(clean);
    if (file) return { kind: "file", path: clean, file };
    if (own(`${clean}/index.html`)) {
      const last = clean.split("/").pop() ?? clean;
      return { kind: "redirect", location: `${last}/` };
    }
  }
  const last = clean.split("/").pop() ?? "";
  if (!last.includes(".")) {
    const index = own("index.html");
    if (index) return { kind: "file", path: "index.html", file: index };
  }
  return { kind: "missing" };
}

function siteContext(site: PublishedSite): AdapterContext {
  return {
    operationId: "site-share-read",
    traceId: "site-share-read",
    spaceId: site.spaceId,
    userId: site.userId,
    signal: new AbortController().signal,
  };
}

/**
 * Anyone with a site's link opens it here, signed out: the static files share_site copied from
 * the agent's computer. Every token that opens no site gets the same 404, and nothing here runs
 * tools or models.
 */
export function mountSharedSites(
  app: Hono,
  deps: { prisma: PrismaClient; artifacts: ArtifactStore },
  clientIp: (c: Context) => string | undefined,
) {
  const reads = windowCounter(MINUTE_MS);
  const notFound = (c: Context) =>
    c.text("Not found", 404, { ...BASE_HEADERS, "cache-control": "no-store" });
  const serve = async (c: Context, rest: string | undefined) => {
    if (reads(throttleKey(clientIp(c))) > READS_PER_IP_PER_MINUTE) {
      return c.text("Too many requests", 429, {
        ...BASE_HEADERS,
        "cache-control": "no-store",
        "retry-after": "60",
      });
    }
    const token = c.req.param("token") ?? "";
    const site = await readPublishedSite(deps.prisma, token);
    if (!site) return notFound(c);
    // The site's root without its slash would resolve relative links against /sites/.
    if (rest === undefined) {
      return c.redirect(`${SITE_PATH_PREFIX}${token}/`, 301);
    }
    const found = lookupSiteFile(site.record.files, rest);
    if (found.kind === "missing") return notFound(c);
    if (found.kind === "redirect") return c.redirect(found.location, 301);
    try {
      const bytes = await deps.artifacts.get(found.file.storageKey, siteContext(site));
      return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
        ...BASE_HEADERS,
        "content-type": found.file.mimeType,
        "cache-control": "public, max-age=60",
      });
    } catch (error) {
      getLogger().warn("site_share.read_failed", { error });
      return notFound(c);
    }
  };
  const restOf = (c: Context, token: string) => {
    const pathname = new URL(c.req.url).pathname;
    const base = `${SITE_PATH_PREFIX}${token}`;
    return pathname.length > base.length ? pathname.slice(base.length + 1) : undefined;
  };
  app.get(`${SITE_PATH_PREFIX}:token`, (c) => serve(c, undefined));
  app.get(`${SITE_PATH_PREFIX}:token/*`, (c) => serve(c, restOf(c, c.req.param("token") ?? "")));
}

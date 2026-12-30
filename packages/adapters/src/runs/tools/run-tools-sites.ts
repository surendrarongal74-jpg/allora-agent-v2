import { randomBytes } from "node:crypto";
import type { ComputerFileEntry } from "@rakazo/adapter-kit";
import { getLogger } from "@rakazo/logging";
import { resolveBotWorkspacePath } from "../../computers/screens/computer-support.js";
import { webOriginFromEnv } from "../../server/server-foundation.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";

/** The ExternalEffect kind a published site is kept under; its idempotency key carries the token. */
export const SITE_SHARE_KIND = "site_share";
/** Public path a published site is served from: `${SITE_PATH_PREFIX}<token>/`. */
export const SITE_PATH_PREFIX = "/api/v1/sites/";

const MAX_FILES = 400;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
const MAX_DEPTH = 8;
const SKIPPED_DIRS = new Set(["node_modules", ".git", ".cache", "__pycache__"]);

/** A site token is 18 random bytes as base64url: 24 characters. */
const SITE_TOKEN_BYTES = 18;
const SITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{24}$/;

export function isSiteToken(token: string): boolean {
  return SITE_TOKEN_PATTERN.test(token);
}

export function siteShareKey(token: string) {
  return `${SITE_SHARE_KIND}:${token}`;
}

export function siteUrl(origin: string, token: string) {
  return `${origin.replace(/\/+$/, "")}${SITE_PATH_PREFIX}${token}/`;
}

/** A file of a published site: where its bytes are stored, and how to serve them. */
export interface SiteFile {
  storageKey: string;
  mimeType: string;
  size: number;
}

export interface SiteShareRecord {
  token: string;
  title: string;
  /** Site-relative path ("index.html", "assets/app.js") to its stored file. */
  files: Record<string, SiteFile>;
}

const MIME_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  webmanifest: "application/manifest+json",
  txt: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
  xml: "application/xml",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  bmp: "image/bmp",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  pdf: "application/pdf",
  wasm: "application/wasm",
  csv: "text/csv; charset=utf-8",
};

export function siteMimeType(path: string): string {
  const extension = path.split("/").pop()?.split(".").pop()?.toLowerCase() ?? "";
  return MIME_TYPES[extension] ?? "application/octet-stream";
}

function baseName(path: string) {
  return path.replace(/\/+$/, "").split("/").pop() ?? path;
}

/**
 * share_site: copies a built website folder from the bot's computer into storage and returns a
 * public link anyone can open, with no sign-in, that keeps working after the computer stops.
 */
async function shareSite(ctx: RunContext, call: ToolCall) {
  const { deps, bot, context, run } = ctx;
  const requested = String(call.args.path ?? "").trim();
  const title =
    (typeof call.args.title === "string" && call.args.title.trim().slice(0, 120)) || "Website";
  if (!requested) return call.finish({ error: "path is required: the folder holding index.html" });
  const artifacts = deps.artifacts;
  if (!artifacts) return call.finish({ error: "file storage is unavailable on this server" });
  const computer = await ctx.computer.get("tool", call.name);
  const root = resolveBotWorkspacePath(ctx.computer.mode, bot.id, requested);

  // Walk the folder: each entry's site path is its parent's site path plus its own name.
  const found: Array<{ entry: ComputerFileEntry; sitePath: string }> = [];
  let total = 0;
  const walk = async (dir: string, prefix: string, depth: number): Promise<string | undefined> => {
    if (depth > MAX_DEPTH) return undefined;
    let entries: ComputerFileEntry[];
    try {
      entries = await deps.sandbox.listFiles(computer, dir, context);
    } catch {
      return depth === 0 ? `folder not found: ${requested}` : undefined;
    }
    for (const entry of entries) {
      const name = baseName(entry.path);
      if (!name || name.startsWith(".")) continue;
      const sitePath = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === "dir") {
        if (SKIPPED_DIRS.has(name)) continue;
        const failure = await walk(entry.path, sitePath, depth + 1);
        if (failure) return failure;
        continue;
      }
      if (entry.size > MAX_FILE_BYTES) continue;
      if (found.length >= MAX_FILES)
        return `too many files (over ${MAX_FILES}); share the built output folder (e.g. dist/)`;
      total += entry.size;
      if (total > MAX_TOTAL_BYTES)
        return "site is too large (over 40 MB); share the built output folder (e.g. dist/)";
      found.push({ entry, sitePath });
    }
    return undefined;
  };
  const failure = await walk(root, "", 0);
  if (failure) return call.finish({ error: failure, path: requested });
  if (!found.some(({ sitePath }) => sitePath === "index.html"))
    return call.finish({
      error:
        "no index.html at the top of that folder. Build the site first (for Vite use `base: './'` and share dist/), then pass the folder that holds index.html.",
      path: requested,
    });

  const files: Record<string, SiteFile> = {};
  const stored: string[] = [];
  try {
    for (const { entry, sitePath } of found) {
      const bytes = await deps.sandbox.readFile(computer, entry.path, context, {
        maxBytes: MAX_FILE_BYTES,
      });
      const mimeType = siteMimeType(sitePath);
      const put = await artifacts.put({ name: baseName(sitePath), mimeType, bytes }, context);
      stored.push(put.id);
      files[sitePath] = { storageKey: put.id, mimeType, size: bytes.byteLength };
    }
    const token = randomBytes(SITE_TOKEN_BYTES).toString("base64url");
    const record: SiteShareRecord = { token, title, files };
    await deps.prisma.externalEffect.create({
      data: {
        spaceId: run.spaceId,
        runId: run.id,
        kind: SITE_SHARE_KIND,
        idempotencyKey: siteShareKey(token),
        status: "published",
        request: { path: requested, title, botId: bot.id, userId: run.userId },
        result: record as unknown as object,
      },
    });
    const url = siteUrl(webOriginFromEnv(process.env), token);
    return call.finish({
      ok: true,
      url,
      title,
      files: found.length,
      note: "Public link: anyone with it can open the site without signing in, and it keeps working after the computer stops. Put this exact URL on its own line in your reply; the chat shows it as a live preview with a Share button. Never give the user a localhost link.",
    });
  } catch (error) {
    getLogger().warn("share_site.failed", { "run.id": run.id, error });
    await Promise.all(stored.map((id) => artifacts.remove(id, context).catch(() => undefined)));
    return call.finish({
      error: error instanceof Error ? error.message : "could not publish the site",
      path: requested,
    });
  }
}

export const siteTools: ToolHandlers = {
  share_site: shareSite,
};

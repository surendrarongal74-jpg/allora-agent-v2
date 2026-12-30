import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import type { SiteShareRecord } from "./run-tools-sites.js";
import {
  isSiteToken,
  SITE_SHARE_KIND,
  siteMimeType,
  siteShareKey,
  siteTools,
  siteUrl,
} from "./run-tools-sites.js";

type Entry = { path: string; kind: "file" | "dir"; size: number };

function setup(tree: Record<string, Entry[]>, bytes: Record<string, string> = {}) {
  const listFiles = vi.fn(async (_computer: unknown, dir: string) => {
    const entries = tree[dir];
    if (!entries) throw new Error("ENOENT");
    return entries;
  });
  const readFile = vi.fn(async (_computer: unknown, path: string) =>
    new TextEncoder().encode(bytes[path] ?? "x"),
  );
  let next = 0;
  const put = vi.fn(async () => ({ id: `artifact-${++next}`, hash: "h" }));
  const remove = vi.fn(async () => undefined);
  const create = vi.fn(async () => ({}));
  const get = vi.fn(async () => ({ id: "computer-1" }));
  const ctx = {
    bot: { id: "bot-1" },
    run: { id: "run-1", spaceId: "space-1", userId: "user-1" },
    computer: { mode: "dedicated", get },
    context: { signal: new AbortController().signal },
    deps: {
      artifacts: { put, remove },
      sandbox: { listFiles, readFile },
      prisma: { externalEffect: { create } },
    },
  } as unknown as RunContext;
  const finish = vi.fn((result: unknown) => result);
  const share = (args: Record<string, unknown>) =>
    siteTools.share_site!(ctx, { name: "share_site", args, finish } as unknown as ToolCall);
  return { share, listFiles, readFile, put, remove, create };
}

const file = (path: string, size = 10): Entry => ({ path, kind: "file", size });
const dir = (path: string): Entry => ({ path, kind: "dir", size: 0 });

describe("site helpers", () => {
  it("types the files a built site serves", () => {
    expect(siteMimeType("index.html")).toBe("text/html; charset=utf-8");
    expect(siteMimeType("assets/app.B1x.js")).toBe("text/javascript; charset=utf-8");
    expect(siteMimeType("assets/Logo.SVG")).toBe("image/svg+xml");
    expect(siteMimeType("fonts/a.woff2")).toBe("font/woff2");
    expect(siteMimeType("README")).toBe("application/octet-stream");
  });

  it("builds the public link on the web origin, with a trailing slash", () => {
    expect(siteUrl("https://app.example.com/", "tok")).toBe(
      "https://app.example.com/api/v1/sites/tok/",
    );
  });

  it("accepts only the 24-character base64url tokens share_site mints", () => {
    expect(isSiteToken("A".repeat(24))).toBe(true);
    expect(isSiteToken("abc_DEF-123456789012345x")).toBe(true);
    expect(isSiteToken("A".repeat(23))).toBe(false);
    expect(isSiteToken("../../etc/passwd/aaaaaaaa")).toBe(false);
    expect(isSiteToken(`${"A".repeat(23)}=`)).toBe(false);
  });
});

describe("share_site", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("copies the built folder into storage and returns a public link, never localhost", async () => {
    vi.stubEnv("WEB_ORIGIN", "https://app.example.com");
    const { share, put, create, readFile } = setup(
      {
        "app/dist": [
          file("app/dist/index.html"),
          dir("app/dist/assets"),
          file("app/dist/.DS_Store"),
          dir("app/dist/node_modules"),
        ],
        "app/dist/assets": [file("app/dist/assets/app.js"), file("app/dist/assets/app.css")],
      },
      { "app/dist/index.html": "<h1>hi</h1>" },
    );
    const result = (await share({ path: "app/dist", title: "Bakery" })) as {
      ok: boolean;
      url: string;
      files: number;
    };
    expect(result.ok).toBe(true);
    expect(result.files).toBe(3);
    expect(result.url).toMatch(
      /^https:\/\/app\.example\.com\/api\/v1\/sites\/[A-Za-z0-9_-]{24}\/$/,
    );
    expect(result.url).not.toContain("localhost");
    expect(readFile).toHaveBeenCalledTimes(3);
    expect(put).toHaveBeenCalledWith(
      expect.objectContaining({ name: "index.html", mimeType: "text/html; charset=utf-8" }),
      expect.anything(),
    );
    const token = result.url.split("/").at(-2)!;
    expect(isSiteToken(token)).toBe(true);
    const data = (create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).toMatchObject({
      spaceId: "space-1",
      runId: "run-1",
      kind: SITE_SHARE_KIND,
      idempotencyKey: siteShareKey(token),
      status: "published",
    });
    const record = data.result as SiteShareRecord;
    expect(record.token).toBe(token);
    expect(record.title).toBe("Bakery");
    expect(Object.keys(record.files).sort()).toEqual([
      "assets/app.css",
      "assets/app.js",
      "index.html",
    ]);
    expect(record.files["assets/app.js"]).toMatchObject({
      mimeType: "text/javascript; charset=utf-8",
    });
  });

  it("refuses a folder without index.html at its top", async () => {
    const { share, put, create } = setup({ src: [file("src/main.tsx")] });
    const result = (await share({ path: "src" })) as { error: string };
    expect(result.error).toMatch(/no index\.html/);
    expect(put).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("reports a missing folder and a missing path", async () => {
    const { share } = setup({});
    expect(await share({ path: "nope" })).toMatchObject({ error: "folder not found: nope" });
    expect(await share({})).toMatchObject({ error: expect.stringMatching(/path is required/) });
  });

  it("removes what it stored when recording the link fails", async () => {
    const { share, create, remove } = setup({ dist: [file("dist/index.html")] });
    create.mockRejectedValueOnce(new Error("database down"));
    const result = (await share({ path: "dist" })) as { error: string };
    expect(result.error).toBe("database down");
    expect(remove).toHaveBeenCalledWith("artifact-1", expect.anything());
  });

  it("refuses a site over the size limit", async () => {
    const big = Array.from({ length: 6 }, (_, i) => file(`dist/v${i}.mp4`, 8 * 1024 * 1024));
    const { share, put } = setup({ dist: [file("dist/index.html"), ...big] });
    const result = (await share({ path: "dist" })) as { error: string };
    expect(result.error).toMatch(/too large/);
    expect(put).not.toHaveBeenCalled();
  });
});

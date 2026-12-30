import type { ArtifactStore } from "@rakazo/adapter-kit";
import type { SiteShareRecord } from "@rakazo/adapters";
import { SITE_SHARE_KIND, siteShareKey } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { lookupSiteFile, mountSharedSites, SITE_CONTENT_SECURITY_POLICY } from "./shared-sites.js";

const TOKEN = "abcdefghijklmnopqrstuvwx";
const html = "text/html; charset=utf-8";
const files: SiteShareRecord["files"] = {
  "index.html": { storageKey: "k-index", mimeType: html, size: 5 },
  "assets/app.js": { storageKey: "k-js", mimeType: "text/javascript; charset=utf-8", size: 5 },
  "docs/index.html": { storageKey: "k-docs", mimeType: html, size: 5 },
};

function setup(effect: Record<string, unknown> | null = defaultEffect()) {
  const findUnique = vi.fn(async () => effect);
  const get = vi.fn(async (key: string) => new TextEncoder().encode(`bytes of ${key}`));
  const app = new Hono();
  mountSharedSites(
    app,
    {
      prisma: { externalEffect: { findUnique } } as unknown as PrismaClient,
      artifacts: { get } as unknown as ArtifactStore,
    },
    () => "203.0.113.7",
  );
  const request = (path: string) => app.request(`http://localhost${path}`);
  return { request, findUnique, get };
}

function defaultEffect(): Record<string, unknown> {
  return {
    kind: SITE_SHARE_KIND,
    status: "published",
    spaceId: "space-1",
    request: { userId: "user-1" },
    result: { token: TOKEN, title: "Site", files },
  };
}

describe("lookupSiteFile", () => {
  it("opens index.html for the root and for folders", () => {
    expect(lookupSiteFile(files, "")).toMatchObject({ kind: "file", path: "index.html" });
    expect(lookupSiteFile(files, "docs/")).toMatchObject({ kind: "file", path: "docs/index.html" });
  });

  it("redirects a folder named without its slash", () => {
    expect(lookupSiteFile(files, "docs")).toEqual({ kind: "redirect", location: "docs/" });
  });

  it("falls back to index.html for app routes but not for missing files", () => {
    expect(lookupSiteFile(files, "pricing")).toMatchObject({ path: "index.html" });
    expect(lookupSiteFile(files, "assets/missing.js")).toEqual({ kind: "missing" });
  });

  it("refuses traversal and inherited keys", () => {
    expect(lookupSiteFile(files, "../index.html")).toEqual({ kind: "missing" });
    expect(lookupSiteFile(files, "assets/%2e%2e/index.html")).toEqual({ kind: "missing" });
    expect(lookupSiteFile(files, "%E0%A4%A")).toEqual({ kind: "missing" });
    expect(lookupSiteFile(files, "constructor.js")).toEqual({ kind: "missing" });
  });
});

describe("GET /api/v1/sites/:token/*", () => {
  it("serves the site's files with their types, sandboxed and open to any origin", async () => {
    const { request, findUnique, get } = setup();
    const page = await request(`/api/v1/sites/${TOKEN}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe(html);
    expect(page.headers.get("content-security-policy")).toBe(SITE_CONTENT_SECURITY_POLICY);
    expect(SITE_CONTENT_SECURITY_POLICY).not.toContain("allow-same-origin");
    expect(page.headers.get("access-control-allow-origin")).toBe("*");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await page.text()).toBe("bytes of k-index");
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { idempotencyKey: siteShareKey(TOKEN) } }),
    );
    expect(get).toHaveBeenCalledWith(
      "k-index",
      expect.objectContaining({ spaceId: "space-1", userId: "user-1" }),
    );

    const script = await request(`/api/v1/sites/${TOKEN}/assets/app.js`);
    expect(script.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await script.text()).toBe("bytes of k-js");
  });

  it("redirects the bare token to the site's root", async () => {
    const { request } = setup();
    const response = await request(`/api/v1/sites/${TOKEN}`);
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(`/api/v1/sites/${TOKEN}/`);
  });

  it("answers the same 404 for a malformed, unknown, unpublished or foreign token", async () => {
    const malformed = setup();
    const bad = await malformed.request("/api/v1/sites/short/");
    expect(bad.status).toBe(404);
    expect(malformed.findUnique).not.toHaveBeenCalled();

    expect((await setup(null).request(`/api/v1/sites/${TOKEN}/`)).status).toBe(404);
    expect(
      (await setup({ ...defaultEffect(), status: "removed" }).request(`/api/v1/sites/${TOKEN}/`))
        .status,
    ).toBe(404);
    expect(
      (await setup({ ...defaultEffect(), kind: "email" }).request(`/api/v1/sites/${TOKEN}/`))
        .status,
    ).toBe(404);
    expect(
      (
        await setup({
          ...defaultEffect(),
          result: { token: "zzzzzzzzzzzzzzzzzzzzzzzz", title: "", files },
        }).request(`/api/v1/sites/${TOKEN}/`)
      ).status,
    ).toBe(404);
  });

  it("404s a missing file", async () => {
    const { request } = setup();
    expect((await request(`/api/v1/sites/${TOKEN}/assets/nope.css`)).status).toBe(404);
  });

  it("limits reads per address", async () => {
    const { request } = setup();
    let last = 200;
    for (let i = 0; i < 601; i++) last = (await request(`/api/v1/sites/${TOKEN}/`)).status;
    expect(last).toBe(429);
  });
});

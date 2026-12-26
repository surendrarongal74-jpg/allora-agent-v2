import { describe, expect, it } from "vitest";
import {
  PUBLIK_INSTALL_SECRET_KIND,
  publikInstallRecordId,
  secretPublikInstallStore,
} from "./publik-install-store.js";

type Row = { id: string; userId: string; kind: string; ciphertext: string };

/** The `secrets` table and an inline secret store, enough for the install store. */
function fakes() {
  const rows = new Map<string, Row>();
  const sealedFor = new Map<string, string>();
  const prisma = {
    secret: {
      findFirst: async ({ where }: { where: Partial<Row> }) => {
        const row = rows.get(where.id ?? "");
        return row && row.userId === where.userId && row.kind === where.kind
          ? { ciphertext: row.ciphertext }
          : null;
      },
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { id: string };
        create: Row;
        update: Partial<Row>;
      }) => {
        const existing = rows.get(where.id);
        rows.set(where.id, existing ? { ...existing, ...update } : create);
      },
      deleteMany: async ({ where }: { where: Partial<Row> }) => {
        const row = rows.get(where.id ?? "");
        if (row && row.userId === where.userId && row.kind === where.kind) rows.delete(row.id);
        return { count: 1 };
      },
    },
  };
  let n = 0;
  const secretStore = {
    put: async (plaintext: string, _context: unknown, options?: { recordId?: string }) => {
      const ciphertext = `enc:${++n}`;
      sealedFor.set(ciphertext, `${options?.recordId}|${plaintext}`);
      return { ciphertext } as { ciphertext: string };
    },
    load: async (ref: string, context: string | { recordId: string }) => {
      const [recordId, plaintext] = (sealedFor.get(ref) ?? "|").split(/\|(.*)/s);
      const expected = typeof context === "string" ? context : context.recordId;
      if (recordId !== expected) throw new Error("record mismatch");
      return plaintext ?? "";
    },
  };
  return { rows, prisma, secretStore };
}

const record = {
  installId: "i-1",
  key: "pk_secret",
  generation: 0,
  claimed: false,
  checkedAt: 0,
  seenAt: 0,
  eventAt: 0,
};

describe("secretPublikInstallStore", () => {
  it("keeps the install sealed in one secrets row per user", async () => {
    const { rows, prisma, secretStore } = fakes();
    const store = secretPublikInstallStore({
      prisma: prisma as never,
      secretStore: secretStore as never,
    });
    await store.set("u1", record);
    const row = rows.get(publikInstallRecordId("u1"));
    expect(row).toMatchObject({ userId: "u1", kind: PUBLIK_INSTALL_SECRET_KIND });
    expect(row?.ciphertext).not.toContain("pk_secret");
    expect(await store.get("u1")).toEqual(record);
    await store.set("u1", { ...record, claimed: true });
    expect(rows.size).toBe(1);
    expect((await store.get("u1"))?.claimed).toBe(true);
  });

  it("isolates users and deletes only the asked user's install", async () => {
    const { prisma, secretStore } = fakes();
    const store = secretPublikInstallStore({
      prisma: prisma as never,
      secretStore: secretStore as never,
    });
    await store.set("u1", record);
    await store.set("u2", { ...record, installId: "i-2", key: "pk_two" });
    expect(await store.get("u3")).toBeNull();
    await store.delete("u1");
    expect(await store.get("u1")).toBeNull();
    expect((await store.get("u2"))?.key).toBe("pk_two");
  });

  it("treats unreadable material as no install", async () => {
    const { rows, prisma, secretStore } = fakes();
    const store = secretPublikInstallStore({
      prisma: prisma as never,
      secretStore: secretStore as never,
    });
    const id = publikInstallRecordId("u1");
    const sealed = await secretStore.put('{"key":"not-a-pk"}', {}, { recordId: id });
    rows.set(id, {
      id,
      userId: "u1",
      kind: PUBLIK_INSTALL_SECRET_KIND,
      ciphertext: sealed.ciphertext,
    });
    expect(await store.get("u1")).toBeNull();
  });
});

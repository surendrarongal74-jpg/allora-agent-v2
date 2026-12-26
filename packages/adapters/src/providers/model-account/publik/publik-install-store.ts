import type { SecretStore } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import type { PublikInstallRecord, PublikInstallStore } from "./publik-install.js";

/** The kind of the `secrets` row that holds one person's publik install. */
export const PUBLIK_INSTALL_SECRET_KIND = "model_account:publik";

/** One row per user, so its id is known before the secret is sealed for it. */
export function publikInstallRecordId(userId: string): string {
  return `publik_install_${userId}`;
}

function parse(plaintext: string): PublikInstallRecord | null {
  try {
    const value = JSON.parse(plaintext) as Partial<PublikInstallRecord> | null;
    if (
      !value ||
      typeof value.installId !== "string" ||
      typeof value.key !== "string" ||
      !value.key.startsWith("pk_") ||
      typeof value.generation !== "number"
    )
      return null;
    return {
      installId: value.installId,
      key: value.key,
      generation: value.generation,
      claimed: value.claimed === true,
      checkedAt: typeof value.checkedAt === "number" ? value.checkedAt : 0,
      seenAt: typeof value.seenAt === "number" ? value.seenAt : 0,
      eventAt: typeof value.eventAt === "number" ? value.eventAt : 0,
      ...(value.usageOff === true ? { usageOff: true } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Keeps each person's publik install (with its `pk_` key) sealed in the `secrets` table, so it
 * goes with the user like every other credential and the key is never stored in the clear.
 */
export function secretPublikInstallStore(deps: {
  prisma: Pick<PrismaClient, "secret">;
  secretStore: Pick<SecretStore, "put" | "load">;
}): PublikInstallStore {
  return {
    async get(userId) {
      const id = publikInstallRecordId(userId);
      const row = await deps.prisma.secret.findFirst({
        where: { id, userId, kind: PUBLIK_INSTALL_SECRET_KIND },
        select: { ciphertext: true },
      });
      if (!row) return null;
      return parse(await deps.secretStore.load(row.ciphertext, { recordId: id }));
    },
    async set(userId, record) {
      const id = publikInstallRecordId(userId);
      const sealed = await deps.secretStore.put(
        JSON.stringify(record),
        {
          operationId: "publik-install",
          traceId: "publik-install",
          spaceId: "",
          userId,
          signal: new AbortController().signal,
        },
        { recordId: id },
      );
      await deps.prisma.secret.upsert({
        where: { id },
        create: { id, userId, kind: PUBLIK_INSTALL_SECRET_KIND, ciphertext: sealed.ciphertext },
        update: { ciphertext: sealed.ciphertext },
      });
    },
    async delete(userId) {
      await deps.prisma.secret.deleteMany({
        where: { id: publikInstallRecordId(userId), userId, kind: PUBLIK_INSTALL_SECRET_KIND },
      });
    },
  };
}

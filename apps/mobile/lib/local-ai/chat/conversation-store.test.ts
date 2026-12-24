import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryConversationFiles } from "./chat.test-support";
import { conversationsFolder, newConversation, openConversationStore } from "./conversation-store";
import { sha256Hex } from "./sha256";

const withMessage = (id: string, content: string, now = 1) => ({
  ...newConversation(id, now),
  messages: [{ role: "user" as const, content, createdAt: now }],
});

describe("sha256Hex", () => {
  it("matches the standard digest across block boundaries and non-ASCII text", () => {
    for (const text of ["", "abc", "a".repeat(55), "a".repeat(64), "user-ñ-✓".repeat(20)]) {
      expect(sha256Hex(text)).toBe(createHash("sha256").update(text).digest("hex"));
    }
  });
});

describe("openConversationStore", () => {
  it("reads back what it saved, newest first", async () => {
    const io = memoryConversationFiles();
    const store = openConversationStore(io, "account-1");
    await store.save(withMessage("a", "first", 1));
    await store.save(withMessage("b", "second", 2));
    expect(await store.get("a")).toEqual(withMessage("a", "first", 1));
    expect((await store.list()).map((c) => c.id)).toEqual(["b", "a"]);
    expect([...io.files.keys()]).toContain(`conversations/${sha256Hex("account-1")}/a.json`);
  });

  it("keeps each account's conversations apart", async () => {
    const io = memoryConversationFiles();
    await openConversationStore(io, "account-1").save(withMessage("a", "private"));
    const other = openConversationStore(io, "account-2");
    expect(await other.get("a")).toBeNull();
    expect(await other.list()).toEqual([]);
  });

  it("leaves out a damaged file", async () => {
    const io = memoryConversationFiles();
    const store = openConversationStore(io, "account-1");
    await store.save(withMessage("a", "kept"));
    io.files.set(`${conversationsFolder("account-1")}/b.json`, "{not json");
    io.files.set(`${conversationsFolder("account-1")}/c.json`, JSON.stringify({ id: "c" }));
    expect(await store.get("b")).toBeNull();
    expect((await store.list()).map((c) => c.id)).toEqual(["a"]);
  });

  it("refuses an id that would leave the account's folder", async () => {
    const store = openConversationStore(memoryConversationFiles(), "account-1");
    expect(await store.get("../x")).toBeNull();
    await expect(store.remove("../x")).rejects.toThrow();
  });

  it("removes a conversation", async () => {
    const store = openConversationStore(memoryConversationFiles(), "account-1");
    await store.save(withMessage("a", "gone"));
    await store.remove("a");
    expect(await store.get("a")).toBeNull();
  });
});

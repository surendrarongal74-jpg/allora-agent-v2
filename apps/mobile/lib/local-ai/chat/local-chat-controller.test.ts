import { describe, expect, it, vi } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import { memoryStore } from "../engine/engine.test-support";
import { LocalModelEngine } from "../engine/model-engine";
import { phone } from "../policy/policy.test-support";
import { catalogModelFiles } from "../runtime/model-file.test-support";
import { fakeModelFiles, memoryConversationFiles, scriptedRuntime } from "./chat.test-support";
import { openConversationStore } from "./conversation-store";
import type { ExecutionMode } from "./execution-mode";
import { conversationIdForBot, LocalChatController } from "./local-chat-controller";

const SMALL = "lfm3-1.7b";
const LARGE = "qwen3.5-9b";

function memoryChoice<T extends string>(initial: T | null) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    async set(next: T | null) {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

async function setup({
  mode = "local" as ExecutionMode,
  modelId = SMALL as string | null,
  online = true,
  installed = [SMALL, LARGE],
  pieces = ["Hi", " there"],
} = {}) {
  const runtime = scriptedRuntime(pieces);
  const profile = phone.android8();
  const engine = new LocalModelEngine({
    catalog: bundledCatalog,
    profile,
    store: memoryStore(),
    files: fakeModelFiles(installed),
    runtime: async () => runtime,
    openFile: catalogModelFiles(bundledCatalog),
    network: async () => ({ online, metered: false }),
    runtimeVersion: "1.0/16",
  });
  await engine.start();
  const io = memoryConversationFiles();
  const store = openConversationStore(io, "account-1");
  const modeChoice = memoryChoice<ExecutionMode>(mode);
  const modelChoice = memoryChoice<string>(modelId);
  const controller = new LocalChatController({
    engine,
    catalog: bundledCatalog,
    profile,
    store,
    mode: modeChoice,
    model: modelChoice,
    network: async () => ({ online, metered: false }),
    now: () => 1000,
  });
  await controller.open("c1");
  return { controller, runtime, store, io, modeChoice, modelChoice };
}

describe("LocalChatController", () => {
  it("streams a local answer and shows the saved turns", async () => {
    const { controller } = await setup();
    const seen: string[] = [];
    controller.subscribe(() => {
      const streaming = controller.snapshot.streaming;
      if (streaming) seen.push(streaming);
    });
    const cloud = vi.fn(async () => {});
    await controller.send("Hello", cloud);
    expect(seen).toEqual(["Hi", "Hi there"]);
    expect(cloud).not.toHaveBeenCalled();
    expect(controller.snapshot.messages).toEqual([
      { id: "c1-0", role: "user", text: "Hello" },
      { id: "c1-1", role: "bot", text: "Hi there" },
    ]);
    expect(controller.snapshot.generating).toBe(false);
    expect(controller.snapshot.error).toBeNull();
    expect(controller.snapshot.conversations.map((item) => item.id)).toEqual(["c1"]);
  });

  it("reports not_installed when no model is chosen in local mode", async () => {
    const { controller } = await setup({ modelId: null });
    await controller.send("Hello", vi.fn());
    expect(controller.snapshot.error).toBe("not_installed");
  });

  it("reports insufficient_memory for a model this phone cannot hold", async () => {
    const { controller } = await setup({ modelId: LARGE });
    await controller.send("Hello", vi.fn());
    expect(controller.snapshot.error).toBe("insufficient_memory");
    expect(controller.snapshot.generating).toBe(false);
  });

  it("holds a complex hybrid message until the user allows the cloud, then sends only it", async () => {
    const { controller, store } = await setup({ mode: "hybrid" });
    await controller.send("Hello", vi.fn());
    const cloud = vi.fn(async (_text: string) => {});
    await controller.send("Please refactor this module", cloud);
    expect(controller.snapshot.error).toBeNull();
    // A small model answers the simple one; the complex one goes local too while there is no consent.
    expect(cloud).not.toHaveBeenCalled();

    const offlineModel = await setup({ mode: "hybrid", modelId: null });
    await offlineModel.controller.send("Hello", cloud);
    expect(offlineModel.controller.snapshot.error).toBe("cloud_not_authorized");
    expect(cloud).not.toHaveBeenCalled();
    await offlineModel.controller.grantCloudConsent();
    expect(cloud).toHaveBeenCalledWith("Hello");
    expect(offlineModel.controller.snapshot.sentToCloud).toBe("Hello");
    expect(offlineModel.controller.snapshot.cloudConsent).toBe(true);
    expect((await offlineModel.store.get("c1"))?.cloudConsent).toBe(true);
    expect((await store.get("c1"))?.cloudConsent).toBe(false);
  });

  it("sends a complex hybrid message to the cloud once allowed, without the history", async () => {
    const { controller } = await setup({ mode: "hybrid" });
    await controller.send("Hello", vi.fn());
    await controller.grantCloudConsent();
    const cloud = vi.fn(async (_text: string) => {});
    await controller.send("Please refactor this module", cloud);
    expect(cloud).toHaveBeenCalledTimes(1);
    expect(cloud).toHaveBeenCalledWith("Please refactor this module");
    expect(controller.snapshot.messages).toHaveLength(2);
  });

  it("reports offline in hybrid mode with consent and no local model", async () => {
    const { controller } = await setup({ mode: "hybrid", modelId: null, online: false });
    await controller.grantCloudConsent();
    await controller.send("Hello", vi.fn());
    expect(controller.snapshot.error).toBe("offline");
  });

  it("follows mode and model changes made elsewhere and refuses a model that is not installed", async () => {
    const { controller, modeChoice } = await setup();
    await modeChoice.set("hybrid");
    expect(controller.snapshot.mode).toBe("hybrid");
    await controller.selectModel("not-a-model");
    expect(controller.snapshot.error).toBe("not_installed");
    expect(controller.installedModelIds()).toEqual(
      bundledCatalog.models.map((model) => model.id).filter((id) => [SMALL, LARGE].includes(id)),
    );
  });

  it("keeps each conversation's turns apart", async () => {
    const { controller } = await setup();
    await controller.send("Hello", vi.fn());
    await controller.open("c2");
    expect(controller.snapshot.messages).toEqual([]);
    expect(controller.snapshot.conversations.map((item) => item.id)).toEqual(["c1"]);
    await controller.open("c1");
    expect(controller.snapshot.messages).toHaveLength(2);
  });
});

describe("conversationIdForBot", () => {
  it("makes an id the store accepts", () => {
    expect(conversationIdForBot("abc-123")).toBe("bot-abc-123");
    expect(conversationIdForBot("a.b/c")).toBe("bot-a_b_c");
  });
});

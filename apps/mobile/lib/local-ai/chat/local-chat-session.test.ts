import { deferred } from "@rakazo/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import type { DeviceProfile } from "../device/device-types";
import { memoryStore } from "../engine/engine.test-support";
import { LocalModelEngine } from "../engine/model-engine";
import { phone } from "../policy/policy.test-support";
import type { LocalModelRuntime } from "../runtime/local-model-runtime";
import { catalogModelFiles } from "../runtime/model-file.test-support";
import { fakeModelFiles, memoryConversationFiles, scriptedRuntime } from "./chat.test-support";
import { openConversationStore } from "./conversation-store";
import { LocalChatSession } from "./local-chat-session";

/** Fits the 8 GB Android phone. */
const SMALL = "lfm3-1.7b";
const OTHER = "gemma-4-e2b-qat";
/** Too large for the 8 GB Android phone. */
const LARGE = "qwen3.5-9b";

async function setup({
  runtime = scriptedRuntime(["Hel", "lo", "!"]) as LocalModelRuntime &
    ReturnType<typeof scriptedRuntime>,
  installed = [SMALL, OTHER, LARGE],
  header,
  profile = phone.android8(),
  timeoutMs,
}: {
  runtime?: ReturnType<typeof scriptedRuntime>;
  installed?: string[];
  header?: Uint8Array;
  profile?: DeviceProfile;
  timeoutMs?: number;
} = {}) {
  const engine = new LocalModelEngine({
    catalog: bundledCatalog,
    profile,
    store: memoryStore(),
    files: fakeModelFiles(installed, header),
    runtime: async () => runtime,
    openFile: catalogModelFiles(bundledCatalog),
    network: async () => {
      throw new Error("Chat must not touch the network");
    },
    runtimeVersion: "1.0/16",
  });
  await engine.start();
  const io = memoryConversationFiles();
  const store = openConversationStore(io, "account-1");
  const session = new LocalChatSession({
    engine,
    catalog: bundledCatalog,
    profile,
    store,
    conversationId: "c1",
    timeoutMs,
    now: () => 1000,
  });
  return { engine, runtime, store, session, io };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("LocalChatSession", () => {
  it("loads the selected model and reports its capabilities", async () => {
    const { engine, session } = await setup();
    await session.selectModel(SMALL);
    expect(engine.loadedModelId).toBe(SMALL);
    expect(session.capabilities()).toMatchObject({ text: true, toolCalling: false });
  });

  it("unloads the model", async () => {
    const { engine, runtime, session } = await setup();
    await session.selectModel(SMALL);
    await session.unload();
    expect(engine.loadedModelId).toBeNull();
    expect(runtime.unload).toHaveBeenCalledTimes(1);
  });

  it("streams the answer and saves both turns", async () => {
    const { session, store } = await setup();
    await session.selectModel(SMALL);
    const pieces: string[] = [];
    const reply = await session.send("Hi", (piece) => pieces.push(piece));
    expect(pieces).toEqual(["Hel", "lo", "!"]);
    expect(reply).toEqual({ text: "Hello!", stopped: false, refusedToolCalls: [] });
    expect((await store.get("c1"))?.messages.map((m) => [m.role, m.content])).toEqual([
      ["user", "Hi"],
      ["assistant", "Hello!"],
    ]);
  });

  it("sends the earlier turns back to the model and keeps them across sessions", async () => {
    const first = await setup();
    await first.session.selectModel(SMALL);
    await first.session.send("One", () => {});
    const again = new LocalChatSession({
      engine: first.engine,
      catalog: bundledCatalog,
      profile: phone.android8(),
      store: openConversationStore(first.io, "account-1"),
      conversationId: "c1",
    });
    await again.selectModel(SMALL);
    await again.send("Two", () => {});
    expect(first.runtime.requests.at(-1)?.messages.map((m) => m.content)).toEqual([
      "One",
      "Hello!",
      "Two",
    ]);
  });

  it("stops an answer halfway and keeps what was written", async () => {
    const step = deferred<void>();
    let calls = 0;
    const runtime = scriptedRuntime(["Hel", "lo", "!"], async () => {
      calls += 1;
      if (calls === 2) await step.promise;
    });
    const { session, store } = await setup({ runtime });
    await session.selectModel(SMALL);
    const reply = session.send("Hi", () => {});
    await vi.waitFor(() => expect(calls).toBe(2));
    session.stop();
    step.resolve();
    expect(await reply).toMatchObject({ text: "Hel", stopped: true });
    expect((await store.get("c1"))?.messages.at(-1)).toMatchObject({
      content: "Hel",
      stopped: true,
    });
  });

  it("answers with no network at all", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { session } = await setup();
    await session.selectModel(SMALL);
    expect((await session.send("Offline?", () => {})).text).toBe("Hello!");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("unloads the previous model when switching", async () => {
    const { engine, runtime, session } = await setup();
    await session.selectModel(SMALL);
    await session.selectModel(OTHER);
    expect(runtime.unload).toHaveBeenCalledTimes(1);
    expect(engine.loadedModelId).toBe(OTHER);
    expect(session.selectedModelId).toBe(OTHER);
  });

  it("refuses a model this phone does not have the memory for, before loading it", async () => {
    const { runtime, session } = await setup();
    await expect(session.selectModel(LARGE)).rejects.toMatchObject({ code: "insufficient_memory" });
    expect(runtime.load).not.toHaveBeenCalled();
  });

  it("refuses a model that is not downloaded", async () => {
    const { session } = await setup({ installed: [SMALL] });
    await expect(session.selectModel(OTHER)).rejects.toMatchObject({ code: "not_installed" });
  });

  it("refuses a file that is not a model", async () => {
    const { session } = await setup({ header: new TextEncoder().encode("<htm") });
    await expect(session.selectModel(SMALL)).rejects.toMatchObject({ code: "invalid_file" });
  });

  it("maps a runtime that cannot load the model to load_failed", async () => {
    const runtime = scriptedRuntime([]);
    runtime.load.mockRejectedValue(new Error("unsupported architecture"));
    const { session } = await setup({ runtime });
    await expect(session.selectModel(SMALL)).rejects.toMatchObject({ code: "load_failed" });
  });

  it("maps a failed answer to generation_failed and keeps the question", async () => {
    const runtime = scriptedRuntime([]);
    runtime.generate.mockRejectedValue(new Error("decode failed"));
    const { session, store } = await setup({ runtime });
    await session.selectModel(SMALL);
    await expect(session.send("Hi", () => {})).rejects.toMatchObject({
      code: "generation_failed",
    });
    expect((await store.get("c1"))?.messages.map((m) => m.content)).toEqual(["Hi"]);
  });

  it("stops an answer that runs past the timeout", async () => {
    const never = deferred<void>();
    const runtime = scriptedRuntime(["a", "b"], () => never.promise);
    const { session } = await setup({ runtime, timeoutMs: 5000 });
    await session.selectModel(SMALL);
    vi.useFakeTimers();
    const reply = session.send("Hi", () => {});
    const settled = expect(reply).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(5000);
    never.resolve();
    await settled;
    expect(session.generating).toBe(false);
  });

  it("reloads the model when the phone unloaded it in the background", async () => {
    const { engine, session } = await setup();
    await session.selectModel(SMALL);
    await engine.unload();
    expect((await session.send("Back", () => {})).text).toBe("Hello!");
    expect(engine.loadedModelId).toBe(SMALL);
  });

  it("refuses tool calls the model writes", async () => {
    const runtime = scriptedRuntime(['Sure.<tool_call>{"name":"send_email"}</tool_call>']);
    const { session } = await setup({ runtime });
    await session.selectModel(SMALL);
    expect(await session.send("Email Bob", () => {})).toMatchObject({
      text: "Sure.",
      refusedToolCalls: [{ name: "send_email", reason: "permission_required" }],
    });
  });
});

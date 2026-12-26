import { createHash } from "node:crypto";
import type { AppStateEvent, AppStateStatus } from "react-native";
import { describe, expect, it, vi } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import {
  fakeModelFiles,
  memoryConversationFiles,
  scriptedRuntime,
} from "../chat/chat.test-support";
import type { Conversation } from "../chat/conversation-store";
import { openConversationStore } from "../chat/conversation-store";
import type { ExecutionMode } from "../chat/execution-mode";
import type { AppStateSource } from "../chat/lifecycle";
import { watchAppLifecycle } from "../chat/lifecycle";
import { LocalChatController } from "../chat/local-chat-controller";
import { LocalChatSession } from "../chat/local-chat-session";
import type { DownloadIo, FileDownloadRequest } from "../downloads/resumable-download";
import { DownloadFailed, downloadedBytes, downloadFile } from "../downloads/resumable-download";
import { memoryStore } from "../engine/engine.test-support";
import { LocalModelEngine } from "../engine/model-engine";
import { phone } from "../policy/policy.test-support";
import { selectModel } from "../policy/select-model";
import { catalogModelFiles } from "../runtime/model-file.test-support";

/**
 * Release acceptance checks for local AI that code can prove. Each one runs the real engine,
 * session, controller, policy or downloader against in-memory phones, files and runtimes.
 */

const SMALL = "lfm3-1.7b";
const LARGE = "qwen3.5-9b";
const OFFLINE = { online: false, metered: false };

function memoryChoice<T extends string>(initial: T | null) {
  let value = initial;
  return {
    get: () => value,
    async set(next: T | null) {
      value = next;
    },
    subscribe: () => () => undefined,
  };
}

async function phoneEngine({
  installed = [SMALL, LARGE],
  runtime = scriptedRuntime(["Hi", " there", "!"]),
  online = true,
  store = memoryStore(),
  files = fakeModelFiles(installed),
} = {}) {
  const network = vi.fn(async () => ({ online, metered: false }));
  const engine = new LocalModelEngine({
    catalog: bundledCatalog,
    profile: phone.android8(),
    store,
    files,
    runtime: async () => runtime,
    openFile: catalogModelFiles(bundledCatalog),
    network,
    runtimeVersion: "1.0/16",
  });
  await engine.start();
  return { engine, runtime, network, store, files };
}

async function controllerFor({
  mode,
  modelId,
  online,
  io = memoryConversationFiles(),
  accountId = "account-a",
}: {
  mode: ExecutionMode;
  modelId: string | null;
  online: boolean;
  io?: ReturnType<typeof memoryConversationFiles>;
  accountId?: string;
}) {
  const { engine, runtime } = await phoneEngine({ online });
  const store = openConversationStore(io, accountId);
  const controller = new LocalChatController({
    engine,
    catalog: bundledCatalog,
    profile: phone.android8(),
    store,
    mode: memoryChoice<ExecutionMode>(mode),
    model: memoryChoice<string>(modelId),
    network: async () => (online ? { online: true, metered: false } : OFFLINE),
    now: () => 1000,
  });
  await controller.open("c1");
  return { controller, store, runtime, engine };
}

function fakeAppState() {
  const listeners = new Map<AppStateEvent, Set<(state: AppStateStatus) => void>>();
  const source: AppStateSource = {
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
      return { remove: () => set.delete(listener) };
    },
  };
  const emit = (type: AppStateEvent, state: AppStateStatus = "active") => {
    for (const listener of listeners.get(type) ?? []) listener(state);
  };
  return { source, emit };
}

describe("acceptance: answering without the internet", () => {
  it("answers on the phone in local mode while offline", async () => {
    const { controller, runtime } = await controllerFor({
      mode: "local",
      modelId: SMALL,
      online: false,
    });
    await controller.send("Hello", vi.fn());

    expect(controller.snapshot.error).toBeNull();
    expect(runtime.generate).toHaveBeenCalledTimes(1);
    expect(controller.snapshot.messages.map((m) => m.text)).toEqual(["Hello", "Hi there!"]);
  });
});

describe("acceptance: hybrid mode and the cloud", () => {
  it("never sends to the cloud without the user's consent", async () => {
    const cloud = vi.fn(async (_text: string) => {});
    for (const online of [true, false]) {
      for (const modelId of [SMALL, null]) {
        const { controller } = await controllerFor({ mode: "hybrid", modelId, online });
        await controller.send("Hello", cloud);
        await controller.send("Please refactor this whole module and explain each change", cloud);
      }
    }
    expect(cloud).not.toHaveBeenCalled();
  });
});

describe("acceptance: phones with little memory", () => {
  it("picks a smaller model when the phone has less memory", () => {
    const small = selectModel(phone.android4(), bundledCatalog);
    const medium = selectModel(phone.android8(), bundledCatalog);
    const large = selectModel(phone.android16(), bundledCatalog);
    const size = (id: string) =>
      bundledCatalog.models.find((model) => model.id === id)?.weights.sizeBytes ?? 0;

    expect(small.model.id).toBe(SMALL);
    expect(size(small.model.id)).toBeLessThan(size(medium.model.id));
    expect(size(medium.model.id)).toBeLessThan(size(large.model.id));
  });

  it("refuses to load a model the phone cannot hold", async () => {
    const { engine } = await phoneEngine();
    const session = new LocalChatSession({
      engine,
      catalog: bundledCatalog,
      profile: phone.android8(),
      store: openConversationStore(memoryConversationFiles(), "a"),
      conversationId: "c1",
    });
    await expect(session.selectModel(LARGE)).rejects.toMatchObject({
      code: "insufficient_memory",
    });
    expect(engine.loadedModelId).toBeNull();
  });
});

const BODY = new Uint8Array(Array.from({ length: 100 }, (_, i) => i));
const SHA = createHash("sha256").update(BODY).digest("hex");
const DESTINATION = "file:///models/m/model.gguf";

function downloadIo(options: { failAt?: number } = {}) {
  const files = new Map<string, Uint8Array>();
  const io: DownloadIo = {
    size: async (path) => files.get(path)?.length ?? 0,
    async fetchRange({ start, end, to, onBytes }) {
      if (options.failAt !== undefined && start >= options.failAt)
        throw new Error("connection lost");
      const bytes = BODY.slice(start, end + 1);
      files.set(to, bytes);
      onBytes(bytes.length);
      return bytes.length;
    },
    async append(from, to) {
      files.set(to, new Uint8Array([...(files.get(to) ?? []), ...(files.get(from) ?? [])]));
      files.delete(from);
    },
    sha256: async (path) =>
      createHash("sha256")
        .update(files.get(path) ?? new Uint8Array())
        .digest("hex"),
    async move(from, to) {
      const bytes = files.get(from);
      if (bytes) files.set(to, bytes);
      files.delete(from);
    },
    async remove(path) {
      files.delete(path);
    },
  };
  return { io, files };
}

const downloadRequest = (change: Partial<FileDownloadRequest> = {}): FileDownloadRequest => ({
  url: "https://models.example/model.gguf",
  destination: DESTINATION,
  sizeBytes: BODY.length,
  sha256: SHA,
  signal: new AbortController().signal,
  network: async () => ({ online: true, metered: false }),
  allowMetered: false,
  pieceBytes: 30,
  ...change,
});

describe("acceptance: downloads", () => {
  it("resumes an interrupted download from the bytes already on the phone", async () => {
    const options: { failAt?: number } = { failAt: 60 };
    const { io, files } = downloadIo(options);
    await expect(downloadFile(io, downloadRequest())).rejects.toThrow("connection lost");
    expect(await downloadedBytes(io, DESTINATION)).toBe(60);

    options.failAt = undefined;
    await downloadFile(io, downloadRequest());
    expect(files.get(DESTINATION)).toEqual(BODY);
  });

  it("rejects a file whose checksum does not match and keeps none of it", async () => {
    const { io, files } = downloadIo();
    await expect(downloadFile(io, downloadRequest({ sha256: "0".repeat(64) }))).rejects.toEqual(
      new DownloadFailed("hash_mismatch"),
    );
    expect(files.size).toBe(0);
  });

  it("rejects a file without the model header before the runtime sees it", async () => {
    const runtime = scriptedRuntime(["x"]);
    const { engine } = await phoneEngine({
      runtime,
      files: fakeModelFiles([SMALL], new TextEncoder().encode("<html>")),
    });
    expect(await engine.load(SMALL)).toEqual({ kind: "failed", reason: "invalid_file" });
    expect(runtime.load).not.toHaveBeenCalled();
  });
});

describe("acceptance: freeing memory", () => {
  async function answering() {
    const { engine, runtime } = await phoneEngine();
    const session = new LocalChatSession({
      engine,
      catalog: bundledCatalog,
      profile: phone.android8(),
      store: openConversationStore(memoryConversationFiles(), "a"),
      conversationId: "c1",
    });
    await session.selectModel(SMALL);
    const app = fakeAppState();
    watchAppLifecycle(app.source, engine, () => session.stop());
    return { engine, runtime, session, app };
  }

  it("stops the answer and releases the model when the app goes to the background", async () => {
    const { engine, runtime, session, app } = await answering();
    const reply = await session.send("Hello", () => app.emit("change", "background"));

    expect(reply).toMatchObject({ text: "Hi", stopped: true });
    await vi.waitFor(() => expect(engine.loadedModelId).toBeNull());
    expect(runtime.unload).toHaveBeenCalledTimes(1);
  });

  it("stops the answer and releases the model on a critical memory warning", async () => {
    const { engine, runtime, session, app } = await answering();
    const reply = await session.send("Hello", () => app.emit("memoryWarning"));

    expect(reply.stopped).toBe(true);
    await vi.waitFor(() => expect(engine.loadedModelId).toBeNull());
    expect(runtime.unload).toHaveBeenCalledTimes(1);
  });
});

describe("acceptance: removing a model", () => {
  it("removes the file, unloads it and forgets it was installed", async () => {
    const files = fakeModelFiles([SMALL]);
    const store = memoryStore();
    const { engine, runtime } = await phoneEngine({ files, store });
    await engine.load(SMALL);

    await engine.remove(SMALL);

    expect(runtime.unload).toHaveBeenCalledTimes(1);
    expect(engine.loadedModelId).toBeNull();
    expect(engine.stateOf(SMALL).status).toBe("not_installed");
    expect(await files.isInstalled(bundledCatalog.models.find((m) => m.id === SMALL)!)).toBe(false);
    expect([...store.values.values()].join()).not.toContain(SMALL);

    const reopened = await phoneEngine({ files, store });
    expect(reopened.engine.stateOf(SMALL).status).toBe("not_installed");
  });
});

describe("acceptance: accounts on one phone", () => {
  it("does not let one account read another account's conversations", async () => {
    const io = memoryConversationFiles();
    const a = await controllerFor({ mode: "local", modelId: SMALL, online: true, io });
    await a.controller.send("Private to A", vi.fn());
    const b = await controllerFor({
      mode: "local",
      modelId: SMALL,
      online: true,
      io,
      accountId: "account-b",
    });

    expect(await b.store.list()).toEqual([]);
    expect(await b.store.get("c1")).toBeNull();
    expect(b.controller.snapshot.messages).toEqual([]);
    const saved: Conversation | null = await a.store.get("c1");
    expect(saved?.messages.map((m) => m.content)).toEqual(["Private to A", "Hi there!"]);
  });
});

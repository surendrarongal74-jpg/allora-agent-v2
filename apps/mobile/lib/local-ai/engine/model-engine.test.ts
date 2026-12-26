import { deferred } from "@rakazo/core/test-async";
import { describe, expect, it, vi } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import type { CatalogModel } from "../catalog/catalog-types";
import type { ModelFiles } from "../downloads/model-download";
import { DownloadFailed, DownloadStopped } from "../downloads/resumable-download";
import { phone } from "../policy/policy.test-support";
import { selectModel } from "../policy/select-model";
import type { LocalLoadOptions, LocalModelRuntime } from "../runtime/local-model-runtime";
import { validModelFiles } from "../runtime/model-file.test-support";
import { memoryStore } from "./engine.test-support";
import { LocalModelEngine } from "./model-engine";
import type { ModelStatus } from "./model-state";

/** The 8 GB Android phone's model, loaded at its class context of 8192 tokens. */
const MODEL = "gemma-4-e2b-qat";

const MODEL_HEADER = new Uint8Array([0x47, 0x47, 0x55, 0x46, 3, 0, 0, 0]);

function fakeFiles(installed: string[] = [], header = MODEL_HEADER): ModelFiles {
  const onDisk = new Set(installed);
  return {
    readHeader: async (_model, length) => header.slice(0, length),
    isInstalled: async (model) => onDisk.has(model.id),
    bytesOnDisk: async (model) => (onDisk.has(model.id) ? model.weights.sizeBytes : 0),
    weightsPath: (model) => `file:///models/${model.id}`,
    async download(model: CatalogModel, options) {
      options.onProgress?.(model.weights.sizeBytes / 2, model.weights.sizeBytes);
      options.onVerifying?.();
      onDisk.add(model.id);
      return `file:///models/${model.id}`;
    },
    remove: (modelId) => onDisk.delete(modelId),
  };
}

function fakeRuntime(load: (options: LocalLoadOptions) => Promise<unknown> = async () => {}) {
  const runtime: LocalModelRuntime = {
    load: vi.fn(async (_path: string, options: LocalLoadOptions) => {
      await load(options);
      return { id: `${options.gpuLayers}/${options.contextTokens}` };
    }),
    generate: vi.fn(async () => ({ text: "hi", stopped: false })),
    unload: vi.fn(async () => {}),
  };
  return runtime;
}

function engine({
  store = memoryStore(),
  files = fakeFiles([MODEL]),
  runtime = fakeRuntime(),
  runtimeVersion = "1.0/16",
} = {}) {
  return new LocalModelEngine({
    catalog: bundledCatalog,
    profile: phone.android8(),
    store,
    files,
    runtime: async () => runtime,
    openFile: validModelFiles(catalogSize),
    network: async () => ({ online: true, metered: false }),
    runtimeVersion,
  });
}

/** Weights on disk are the size the catalogue gives. */
const catalogSize = (path: string) =>
  bundledCatalog.models.find((model) => path.endsWith(`/${model.id}`))?.weights.sizeBytes ?? 0;

const contextsTried = (runtime: LocalModelRuntime) =>
  vi.mocked(runtime.load).mock.calls.map(([, options]) => options.contextTokens);

describe("LocalModelEngine downloads", () => {
  it("downloads and verifies a model, and finds it again on the next launch", async () => {
    const files = fakeFiles();
    const first = engine({ files });
    await first.start();
    const seen: ModelStatus[] = [];
    first.subscribe(() => seen.push(first.stateOf(MODEL).status));
    await first.download(MODEL);
    expect(seen).toEqual(["downloading", "downloading", "verifying", "installed"]);

    const next = engine({ files });
    await next.start();
    expect(next.stateOf(MODEL).status).toBe("installed");
  });

  it("pauses when the phone moves onto cellular, keeping its progress", async () => {
    const files: ModelFiles = {
      ...fakeFiles(),
      async download(model, options) {
        options.onProgress?.(100, model.weights.sizeBytes);
        throw new DownloadStopped("metered");
      },
    };
    const models = engine({ files });
    await models.download(MODEL);
    expect(models.stateOf(MODEL)).toMatchObject({
      status: "paused",
      reason: "metered",
      progress: { receivedBytes: 100 },
    });
  });

  it("fails verification when the hash does not match", async () => {
    const files: ModelFiles = {
      ...fakeFiles(),
      async download(_model, options) {
        options.onVerifying?.();
        throw new DownloadFailed("hash_mismatch");
      },
    };
    const models = engine({ files });
    await models.download(MODEL);
    expect(models.stateOf(MODEL)).toMatchObject({ status: "failed", reason: "checksum_mismatch" });
  });
});

describe("LocalModelEngine loading", () => {
  it("falls back to a safer setting and says the load was degraded", async () => {
    const runtime = fakeRuntime(async (options) => {
      if (options.contextTokens > 2048) throw new Error("context init failed");
    });
    const models = engine({ runtime });
    await models.start();
    expect(await models.load(MODEL)).toEqual({
      kind: "loaded",
      info: { attempt: "cpu_min_context", gpuLayers: 0, contextTokens: 2048, degraded: true },
    });
    expect(models.stateOf(MODEL).status).toBe("ready");
  });

  it("demotes an automatic model that will not load and names the smaller one to use", async () => {
    const models = engine({ runtime: fakeRuntime(() => Promise.reject(new Error("bad file"))) });
    await models.start();
    expect(await models.load(MODEL, { automatic: true })).toEqual({
      kind: "failed",
      reason: "load_failed",
      fallback: "lfm3-1.7b",
    });
    expect(models.history().demoted).toEqual({ [MODEL]: "load_failed" });
  });

  it("asks for the download again when the weights are gone", async () => {
    const files = fakeFiles([MODEL]);
    const models = engine({ files });
    await models.start();
    files.remove(MODEL);
    expect(await models.load(MODEL)).toEqual({ kind: "failed", reason: "file_missing" });
    expect(models.stateOf(MODEL)).toMatchObject({ resumeTo: "not_installed" });
  });
});

describe("LocalModelEngine crash recovery", () => {
  it("skips the setting that crashed the app on the next launch", async () => {
    const store = memoryStore();
    const crashing = engine({ store, runtime: fakeRuntime(() => deferred().promise) });
    await crashing.start();
    void crashing.load(MODEL);
    await vi.waitFor(() => expect(store.values.get("load-pending")).toContain('"cpu"'));

    const runtime = fakeRuntime();
    const relaunched = engine({ store, runtime });
    expect(await relaunched.start()).toEqual({ modelId: MODEL, demoted: false });
    await relaunched.load(MODEL);
    expect(contextsTried(runtime)).toEqual([2048]);
  });

  it("stops picking a model once every setting has crashed", async () => {
    const store = memoryStore();
    store.values.set("load-pending", JSON.stringify({ modelId: MODEL, kind: "cpu_min_context" }));
    const models = engine({ store });
    expect(await models.start()).toEqual({ modelId: MODEL, demoted: true });
    expect(selectModel(phone.android8(), bundledCatalog, models.history()).model.id).toBe(
      "lfm3-1.7b",
    );
  });

  it("gives crashed settings a new try after an app or OS update", async () => {
    const store = memoryStore();
    store.values.set("load-pending", JSON.stringify({ modelId: MODEL, kind: "cpu_min_context" }));
    await engine({ store, runtimeVersion: "1.0/16" }).start();

    const runtime = fakeRuntime();
    const updated = engine({ store, runtime, runtimeVersion: "1.1/16" });
    await updated.start();
    expect(updated.history().demoted).toEqual({});
    await updated.load(MODEL);
    expect(contextsTried(runtime)).toEqual([8192]);
  });

  it("counts a crash while answering only while the app is in front", async () => {
    const store = memoryStore();
    const answer = deferred<{ text: string; stopped: boolean }>();
    const runtime = fakeRuntime();
    vi.mocked(runtime.generate).mockReturnValue(answer.promise);
    const models = engine({ store, runtime });
    await models.start();
    await models.load(MODEL);

    const answering = models.generate(
      { messages: [], maxTokens: 8, temperature: 0, signal: new AbortController().signal },
      () => {},
    );
    await vi.waitFor(() => expect(store.values.get("load-pending")).toContain('"cpu"'));
    await models.setForeground(false);
    expect(store.values.has("load-pending")).toBe(false);
    await models.setForeground(true);
    expect(store.values.has("load-pending")).toBe(true);

    answer.resolve({ text: "hi", stopped: false });
    await answering;
    expect(store.values.has("load-pending")).toBe(false);
  });

  it("refuses a file that is not a model without handing it to the runtime", async () => {
    const runtime = fakeRuntime();
    const models = engine({
      files: fakeFiles([MODEL], new TextEncoder().encode("<html>")),
      runtime,
    });
    await models.start();
    expect(await models.load(MODEL)).toEqual({ kind: "failed", reason: "invalid_file" });
    expect(models.stateOf(MODEL)).toMatchObject({ resumeTo: "not_installed", retryable: false });
    expect(runtime.load).not.toHaveBeenCalled();
  });

  it("loads a file that starts with the model header", async () => {
    const models = engine();
    await models.start();
    expect(await models.load(MODEL)).toMatchObject({ kind: "loaded" });
  });
});

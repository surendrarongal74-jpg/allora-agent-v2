import { describe, expect, it, vi } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import type { ModelFiles } from "../downloads/model-download";
import { phone } from "../policy/policy.test-support";
import { selectModel } from "../policy/select-model";
import type { LocalModelRuntime } from "../runtime/local-model-runtime";
import { catalogModelFiles } from "../runtime/model-file.test-support";
import { memoryStore } from "./engine.test-support";
import { LocalModelEngine } from "./model-engine";

/** The 8 GB Android phone's own model. */
const MODEL = "gemma-4-e2b-qat";
const HEADER = new Uint8Array([0x47, 0x47, 0x55, 0x46]);

function files(): ModelFiles {
  return {
    readHeader: async (_model, length) => HEADER.slice(0, length),
    isInstalled: async () => true,
    bytesOnDisk: async (model) => model.weights.sizeBytes,
    weightsPath: (model) => `file:///models/${model.id}`,
    download: async (model) => `file:///models/${model.id}`,
    remove: () => true,
  };
}

/** A runtime that streams `rate` tokens a second for `seconds`, moving the shared clock. */
function streamingRuntime(clock: { t: number }, rate: number, seconds: number) {
  const runtime: LocalModelRuntime = {
    load: vi.fn(async () => ({ id: "h" })),
    unload: vi.fn(async () => {}),
    generate: vi.fn(async (_handle, _request, onText: (text: string) => void) => {
      const step = 1000 / rate;
      onText("a");
      for (let elapsed = step; elapsed <= seconds * 1000 + 0.001; elapsed += step) {
        clock.t += step;
        onText("a");
      }
      return { text: "done", stopped: false };
    }),
  };
  return runtime;
}

function engine(store = memoryStore(), runtime: LocalModelRuntime, clock: { t: number }) {
  return new LocalModelEngine({
    catalog: bundledCatalog,
    profile: phone.android8(),
    store,
    files: files(),
    runtime: async () => runtime,
    openFile: catalogModelFiles(bundledCatalog),
    network: async () => ({ online: true, metered: false }),
    runtimeVersion: "1.0/16",
    now: () => clock.t,
  });
}

async function answer(models: LocalModelEngine) {
  await models.load(MODEL, { automatic: true });
  await models.generate(
    { messages: [], maxTokens: 64, temperature: 0.7, signal: new AbortController().signal },
    () => {},
  );
}

describe("LocalModelEngine speed measurement", () => {
  it("measures the first 5 seconds of answers and keeps the speed across launches", async () => {
    const clock = { t: 0 };
    const store = memoryStore();
    const first = engine(store, streamingRuntime(clock, 20, 5), clock);
    await first.start();
    await answer(first);
    expect(first.speedOf(MODEL)?.tokensPerSecond).toBeCloseTo(20, 0);
    expect(first.slowModelNotice).toBeNull();

    const next = engine(store, streamingRuntime(clock, 20, 5), clock);
    await next.start();
    expect(next.speedOf(MODEL)?.tokensPerSecond).toBeCloseTo(20, 0);
  });

  it("stops picking a model under 8 tokens a second automatically but still loads it by hand", async () => {
    const clock = { t: 0 };
    const store = memoryStore();
    const runtime = streamingRuntime(clock, 4, 5);
    const first = engine(store, runtime, clock);
    await first.start();
    await answer(first);
    expect(first.speedOf(MODEL)?.tokensPerSecond).toBeCloseTo(4, 0);
    expect(first.slowModelNotice).toMatchObject({
      modelId: MODEL,
      floor: 8,
      offerModelId: "lfm3-1.7b",
    });
    expect(first.history().demoted?.[MODEL]).toBe("too_slow");
    expect(selectModel(phone.android8(), bundledCatalog, first.history()).model.id).not.toBe(MODEL);

    const next = engine(store, runtime, clock);
    await next.start();
    expect(next.history().demoted?.[MODEL]).toBe("too_slow");
    await next.unload();
    const manual = await next.load(MODEL);
    expect(manual.kind).toBe("loaded");
  });

  it("says nothing about a short answer", async () => {
    const clock = { t: 0 };
    const models = engine(memoryStore(), streamingRuntime(clock, 20, 0.3), clock);
    await models.start();
    await answer(models);
    expect(models.speedOf(MODEL)).toBeUndefined();
  });
});

describe("LocalModelEngine memory pressure", () => {
  it("unloads on the first warning and moves to a smaller model on the second within ten minutes", async () => {
    const clock = { t: 0 };
    const models = engine(memoryStore(), streamingRuntime(clock, 20, 0.1), clock);
    await models.start();
    await models.load(MODEL, { automatic: true });
    const firstActions = await models.relieveMemoryPressure("critical");
    expect(firstActions).toEqual([{ type: "release_model", when: "now" }]);
    expect(models.loadedModelId).toBeNull();

    clock.t += 60_000;
    await models.load(MODEL, { automatic: true });
    const second = await models.relieveMemoryPressure("critical");
    expect(second.map((a) => a.type)).toEqual(["release_model", "demote"]);
    expect(models.lowMemoryNotice).toEqual({ from: MODEL, to: "lfm3-1.7b" });
    expect(models.history().demoted?.[MODEL]).toBe("low_memory");
  });
});

import { deferred } from "@rakazo/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import { getModel } from "../catalog/catalog-lookup";
import { memoryStore } from "../engine/engine.test-support";
import { LoadJournal } from "../engine/load-journal";
import type { InitAttempt } from "./init-chain";
import { planInitAttempts, runInitChain } from "./init-chain";
import { phone } from "./policy.test-support";

const { policy } = bundledCatalog;
const choice = { model: getModel(bundledCatalog, "lfm3-1.7b"), contextSize: 4096 };
const kinds = (attempts: InitAttempt[]) => attempts.map((a) => a.kind);

describe("planInitAttempts", () => {
  it("steps from the full GPU down to the CPU at the smallest context on an iPhone", () => {
    const attempts = planInitAttempts(phone.iphone12(), choice, policy);
    expect(kinds(attempts)).toEqual(["gpu", "gpu_reduced", "cpu", "cpu_min_context"]);
    expect(attempts[0]?.options).toMatchObject({ gpuLayers: 99, contextTokens: 4096 });
    expect(attempts[1]?.options.gpuLayers).toBeLessThan(99);
    expect(attempts[3]?.options).toMatchObject({ gpuLayers: 0, contextTokens: 2048 });
  });

  it("starts on the CPU where the GPU is not used", () => {
    expect(kinds(planInitAttempts(phone.android8(), choice, policy))).toEqual([
      "cpu",
      "cpu_min_context",
    ]);
  });

  it("leaves out the reduced GPU attempt when no memory is free beyond the GPU reserve", () => {
    expect(kinds(planInitAttempts(phone.iphone12(1.5), choice, policy))).toEqual([
      "gpu",
      "cpu",
      "cpu_min_context",
    ]);
  });

  it("skips a setting that crashed and every heavier one", () => {
    const crashed = planInitAttempts(phone.iphone12(), choice, policy, {
      crashed: ["gpu_reduced"],
    });
    expect(kinds(crashed)).toEqual(["cpu", "cpu_min_context"]);
    expect(
      planInitAttempts(phone.android8(), choice, policy, { crashed: ["cpu_min_context"] }),
    ).toEqual([]);
  });
});

describe("runInitChain", () => {
  afterEach(() => vi.useRealTimers());

  const attempts = planInitAttempts(phone.iphone12(), choice, policy);

  it("returns the first setting that loads, with the failures before it", async () => {
    const result = await runInitChain({
      modelId: "lfm3-1.7b",
      attempts,
      journal: new LoadJournal(memoryStore()),
      load: async (attempt) => {
        if (attempt.kind !== "cpu") throw new Error("backend init failed");
        return "handle";
      },
      release: async () => {},
    });
    expect(result).toMatchObject({ handle: "handle", attempt: { kind: "cpu" } });
    expect(result.failures.map((f) => f.attempt.kind)).toEqual(["gpu", "gpu_reduced"]);
  });

  it("keeps the running setting in the journal until it ends", async () => {
    const store = memoryStore();
    const loading = deferred<string>();
    const chain = runInitChain({
      modelId: "lfm3-1.7b",
      attempts,
      journal: new LoadJournal(store),
      load: () => loading.promise,
      release: async () => {},
    });
    await vi.waitFor(() =>
      expect(store.values.get("load-pending")).toBe('{"modelId":"lfm3-1.7b","kind":"gpu"}'),
    );
    loading.resolve("handle");
    await chain;
    expect(store.values.has("load-pending")).toBe(false);
  });

  it("moves on from a GPU load past its deadline and frees it when it arrives", async () => {
    vi.useFakeTimers();
    const stuck = deferred<string>();
    const release = vi.fn(async () => {});
    const chain = runInitChain({
      modelId: "lfm3-1.7b",
      attempts,
      journal: new LoadJournal(memoryStore()),
      load: (attempt) =>
        attempt.kind === "gpu" ? stuck.promise : Promise.resolve("reduced handle"),
      release,
    });
    await vi.advanceTimersByTimeAsync(45_000);
    const result = await chain;
    expect(result.attempt.kind).toBe("gpu_reduced");
    expect(result.failures[0]).toMatchObject({ attempt: { kind: "gpu" }, timedOut: true });

    stuck.resolve("late gpu handle");
    await vi.waitFor(() => expect(release).toHaveBeenCalledWith("late gpu handle"));
  });

  it("says when every setting ran out of memory", async () => {
    await expect(
      runInitChain({
        modelId: "lfm3-1.7b",
        attempts: planInitAttempts(phone.android8(), choice, policy),
        journal: new LoadJournal(memoryStore()),
        load: () => Promise.reject(new Error("failed to allocate buffer")),
        release: async () => {},
      }),
    ).rejects.toMatchObject({ reason: "out_of_memory" });
  });
});

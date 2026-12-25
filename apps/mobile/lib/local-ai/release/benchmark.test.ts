import { describe, expect, it } from "vitest";
import { BENCHMARK_PROMPTS, median, runBenchmark } from "./benchmark";
import { manualClock, releaseSetup, SMALL_MODEL, timedRuntime } from "./release.test-support";

describe("median", () => {
  it("takes the middle value, averaging the two middles of an even list", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([undefined, 5])).toBe(5);
    expect(median([])).toBeUndefined();
  });
});

describe("runBenchmark", () => {
  it("runs every prompt through the runtime and summarizes the medians", async () => {
    const clock = manualClock();
    const runtime = timedRuntime(clock);
    const { engine, session } = await releaseSetup(runtime, clock.now);
    await session.selectModel(SMALL_MODEL);

    const summary = await runBenchmark({ engine, now: clock.now });

    expect(runtime.generate).toHaveBeenCalledTimes(BENCHMARK_PROMPTS.length);
    expect(runtime.generate.mock.calls.map(([, request]) => request.messages)).toEqual(
      BENCHMARK_PROMPTS.map((content) => [{ role: "user", content }]),
    );
    expect(summary).toMatchObject({
      modelId: SMALL_MODEL,
      runs: 3,
      loadMs: 300,
      firstTokenMs: 150,
      tokensPerSecond: 10,
    });
    expect(engine.loadedModelId).toBe(SMALL_MODEL);
  });

  it("does nothing without a loaded model", async () => {
    const clock = manualClock();
    const runtime = timedRuntime(clock);
    const { engine } = await releaseSetup(runtime, clock.now);

    expect(await runBenchmark({ engine, now: clock.now })).toBeNull();
    expect(runtime.generate).not.toHaveBeenCalled();
  });

  it("counts a failed answer as an error and leaves it out of the medians", async () => {
    const clock = manualClock();
    const runtime = timedRuntime(clock);
    const { engine, session } = await releaseSetup(runtime, clock.now);
    await session.selectModel(SMALL_MODEL);
    runtime.generate.mockRejectedValueOnce(new Error("native crash"));

    const summary = await runBenchmark({ engine, now: clock.now });

    expect(summary?.runs).toBe(2);
    expect(summary?.metrics.map((metric) => metric.outcome)).toEqual(["error", "ok", "ok"]);
  });

  it("stops between prompts when cancelled", async () => {
    const clock = manualClock();
    const runtime = timedRuntime(clock);
    const { engine, session } = await releaseSetup(runtime, clock.now);
    await session.selectModel(SMALL_MODEL);
    const controller = new AbortController();
    runtime.generate.mockImplementationOnce(async () => {
      controller.abort();
      return { text: "x", stopped: false };
    });

    const summary = await runBenchmark({ engine, now: clock.now, signal: controller.signal });

    expect(runtime.generate).toHaveBeenCalledTimes(1);
    expect(summary?.metrics).toHaveLength(1);
  });
});

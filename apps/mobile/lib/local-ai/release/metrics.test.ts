import { describe, expect, it } from "vitest";
import { memoryConversationFiles } from "../chat/chat.test-support";
import type { GenerationMetric } from "./metrics";
import { metricsPath, openMetricsLog, startGenerationTimer } from "./metrics";
import { manualClock, releaseSetup, SMALL_MODEL, timedRuntime } from "./release.test-support";

const metric = (startedAt: number): GenerationMetric => ({
  modelId: SMALL_MODEL,
  startedAt,
  totalMs: 10,
  outcome: "ok",
  backgrounded: false,
});

describe("startGenerationTimer", () => {
  it("measures first token, total time and tokens per second after the first token", () => {
    const clock = manualClock(1000);
    const timer = startGenerationTimer(clock.now, SMALL_MODEL, 250);
    clock.advance(40);
    timer.token();
    clock.advance(500);
    timer.token();
    const result = timer.finish({
      outcome: "ok",
      backgrounded: false,
      promptTokens: 20,
      completionTokens: 11,
    });

    expect(result).toEqual({
      modelId: SMALL_MODEL,
      startedAt: 1000,
      loadMs: 250,
      firstTokenMs: 40,
      totalMs: 540,
      promptTokens: 20,
      completionTokens: 11,
      tokensPerSecond: 20,
      outcome: "ok",
      backgrounded: false,
    });
  });

  it("leaves out what was not measured instead of guessing", () => {
    const clock = manualClock();
    const result = startGenerationTimer(clock.now, SMALL_MODEL).finish({
      outcome: "error",
      errorCode: "generation_failed",
      backgrounded: true,
    });

    expect(result).toEqual({
      modelId: SMALL_MODEL,
      startedAt: 0,
      totalMs: 0,
      outcome: "error",
      errorCode: "generation_failed",
      backgrounded: true,
    });
    expect(result).not.toHaveProperty("peakMemoryBytes");
  });
});

describe("openMetricsLog", () => {
  it("keeps the last answers of each account apart, oldest first", async () => {
    const io = memoryConversationFiles();
    const a = openMetricsLog(io, "account-a", 3);
    const b = openMetricsLog(io, "account-b", 3);
    await Promise.all([1, 2, 3, 4, 5].map((n) => a.record(metric(n))));
    await b.record(metric(9));

    expect((await a.list()).map((m) => m.startedAt)).toEqual([3, 4, 5]);
    expect((await b.list()).map((m) => m.startedAt)).toEqual([9]);
    expect([...io.files.keys()].sort()).toEqual(
      [metricsPath("account-a"), metricsPath("account-b")].sort(),
    );
    expect([...io.files.keys()].join()).not.toContain("account-a");
  });

  it("reads a damaged file as empty and drops entries it cannot read", async () => {
    const io = memoryConversationFiles();
    io.files.set(metricsPath("a"), "{not json");
    expect(await openMetricsLog(io, "a").list()).toEqual([]);
    io.files.set(metricsPath("a"), JSON.stringify([metric(1), { modelId: "" }]));
    expect(await openMetricsLog(io, "a").list()).toEqual([metric(1)]);
  });
});

describe("answer metrics from a chat session", () => {
  it("records load, first token, token counts and speed for a finished answer", async () => {
    const clock = manualClock();
    const { session, recorded } = await releaseSetup(timedRuntime(clock), clock.now);
    await session.selectModel(SMALL_MODEL);
    await session.send("Hi", () => undefined);

    expect(recorded).toEqual([
      {
        modelId: SMALL_MODEL,
        startedAt: 300,
        firstTokenMs: 150,
        totalMs: 350,
        promptTokens: 12,
        completionTokens: 3,
        tokensPerSecond: 10,
        outcome: "ok",
        backgrounded: false,
      },
    ]);
  });

  it("counts the load when the answer had to load the model", async () => {
    const clock = manualClock();
    const { session, engine, recorded } = await releaseSetup(timedRuntime(clock), clock.now);
    await session.selectModel(SMALL_MODEL);
    await engine.unload();
    await session.send("Hi", () => undefined);

    expect(recorded[0]).toMatchObject({ loadMs: 300, outcome: "ok" });
  });

  it("marks an answer stopped while the app was in the background", async () => {
    const clock = manualClock();
    const { session, engine, recorded } = await releaseSetup(timedRuntime(clock), clock.now);
    await session.selectModel(SMALL_MODEL);
    await session.send("Hi", () => {
      void engine.setForeground(false);
      session.stop();
    });

    expect(recorded[0]).toMatchObject({ outcome: "stopped", backgrounded: true });
  });
});

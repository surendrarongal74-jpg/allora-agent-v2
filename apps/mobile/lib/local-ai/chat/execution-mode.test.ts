import { describe, expect, it } from "vitest";
import type { RouteInput } from "./execution-mode";
import { decideRoute, estimateComplexity } from "./execution-mode";

const input = (change: Partial<RouteInput> = {}): RouteInput => ({
  mode: "hybrid",
  online: true,
  localReady: true,
  fits: true,
  complexity: "simple",
  cloudConsent: false,
  ...change,
});

describe("decideRoute", () => {
  it("never leaves the phone in local mode", () => {
    expect(
      decideRoute(input({ mode: "local", complexity: "complex", cloudConsent: true })),
    ).toEqual({ target: "local" });
    expect(decideRoute(input({ mode: "local", fits: false, cloudConsent: true }))).toEqual({
      blocked: "local_unavailable",
    });
  });

  it("needs a connection in cloud mode", () => {
    expect(decideRoute(input({ mode: "cloud" }))).toEqual({ target: "cloud" });
    expect(decideRoute(input({ mode: "cloud", online: false }))).toEqual({ blocked: "offline" });
  });

  it("answers simple messages on the phone in hybrid mode", () => {
    expect(decideRoute(input({ cloudConsent: true }))).toEqual({ target: "local" });
  });

  it("requires authorization before a hybrid conversation falls back to the cloud", () => {
    expect(decideRoute(input({ localReady: false }))).toEqual({ blocked: "cloud_not_authorized" });
    expect(decideRoute(input({ complexity: "complex" }))).toEqual({ target: "local" });
    expect(decideRoute(input({ localReady: false, cloudConsent: true }))).toEqual({
      target: "cloud",
    });
    expect(decideRoute(input({ complexity: "complex", cloudConsent: true }))).toEqual({
      target: "cloud",
    });
  });

  it("stays local in hybrid mode when offline, and is blocked if the phone cannot answer", () => {
    const offline = input({ online: false, cloudConsent: true, complexity: "complex" });
    expect(decideRoute(offline)).toEqual({ target: "local" });
    expect(decideRoute({ ...offline, fits: false })).toEqual({ blocked: "offline" });
  });
});

describe("estimateComplexity", () => {
  it("treats short plain questions as simple", () => {
    expect(estimateComplexity("What is the capital of France?")).toBe("simple");
  });

  it("treats code, heavy tasks and long messages as complex", () => {
    expect(estimateComplexity("```ts\nconst a = 1;\n```")).toBe("complex");
    expect(estimateComplexity("Please refactor this module")).toBe("complex");
    expect(estimateComplexity("word ".repeat(500))).toBe("complex");
  });
});

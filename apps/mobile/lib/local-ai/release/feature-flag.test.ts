import { describe, expect, it, vi } from "vitest";
import { localAiEnabled, localAiFlag } from "./feature-flag";

describe("localAiFlag", () => {
  it("is on in development builds and off in release builds by default", () => {
    expect(localAiFlag({ dev: true, setting: undefined })).toBe(true);
    expect(localAiFlag({ dev: false, setting: undefined })).toBe(false);
    expect(localAiFlag({ dev: false, setting: "" })).toBe(false);
  });

  it("follows an explicit build setting either way", () => {
    expect(localAiFlag({ dev: false, setting: "on" })).toBe(true);
    expect(localAiFlag({ dev: false, setting: " ON " })).toBe(true);
    expect(localAiFlag({ dev: true, setting: "off" })).toBe(false);
  });

  it("reads the build setting from the environment", () => {
    vi.stubEnv("EXPO_PUBLIC_LOCAL_AI", "on");
    expect(localAiEnabled()).toBe(true);
    vi.stubEnv("EXPO_PUBLIC_LOCAL_AI", "off");
    expect(localAiEnabled()).toBe(false);
    vi.unstubAllEnvs();
  });
});

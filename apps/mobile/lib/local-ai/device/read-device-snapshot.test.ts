import { describe, expect, it, vi } from "vitest";
import { readDeviceSnapshot } from "./read-device-snapshot";

vi.mock("expo-modules-core", () => ({ requireOptionalNativeModule: () => null }));

const native = (reading: object) => ({ read: async () => ({ ...reading }) as never });

describe("readDeviceSnapshot", () => {
  it("reads an Android phone and names the dot-product feature the way the chip tables do", async () => {
    const snapshot = await readDeviceSnapshot(
      native({
        platform: "android",
        osVersion: "16",
        totalRamBytes: 12e9,
        availableBytes: 5e9,
        socModel: "SM8750",
        cpuFeatures: ["asimddp", "i8mm"],
        maxFreqMhz: 4320,
      }),
    );
    expect(snapshot).toMatchObject({
      platform: "android",
      totalRamBytes: 12e9,
      availableBytes: 5e9,
      cpuFeatures: ["asimddp", "i8mm", "dotprod"],
    });
  });

  it("keeps a failed RAM read below every class instead of throwing", async () => {
    const snapshot = await readDeviceSnapshot(
      native({ platform: "ios", osVersion: "26.6.2", totalRamBytes: 0, availableBytes: 0 }),
    );
    expect(snapshot).toMatchObject({ totalRamBytes: 1024 ** 3, availableBytes: undefined });
  });

  it("resolves null where the hardware module is not built in", async () => {
    expect(await readDeviceSnapshot()).toBeNull();
  });
});

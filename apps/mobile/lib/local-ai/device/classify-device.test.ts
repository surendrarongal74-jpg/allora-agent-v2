import { describe, expect, it } from "vitest";
import { bundledChipRules, chipTierFor } from "./chip-tier";
import { classifyDevice, gpuHintFor } from "./classify-device";
import { android, ios } from "./device.test-support";
import { devicePolicy } from "./device-policy";

describe("classifyDevice", () => {
  it("follows the measured memory, not the RAM on the box", () => {
    expect(classifyDevice(ios(11.45, 3.17)).deviceClass).toBe("D");
    expect(classifyDevice(ios(11.45, 2.5)).deviceClass).toBe("C");
    expect(classifyDevice(ios(11.45, 1.0)).deviceClass).toBe("A");
  });

  it("never reaches E on a 12 GB iPhone, where the weights would not fit", () => {
    expect(classifyDevice(ios(11.45, 7.8))).toMatchObject({ memoryClass: "D", deviceClass: "D" });
  });

  it("caps a slow chip below what its memory allows", () => {
    expect(classifyDevice(android(11.2, 5, "Tensor G4"))).toMatchObject({
      memoryClass: "D",
      chipTier: "high",
      chipClass: "C",
      deviceClass: "C",
    });
  });

  it("caps a strong chip by its memory", () => {
    expect(classifyDevice(ios(11.45, 2.5))).toMatchObject({ chipClass: "E", memoryClass: "C" });
  });

  it("gives a phone it cannot read the smallest class", () => {
    const device = classifyDevice({ platform: "android", osVersion: "", totalRamBytes: 0 });
    expect(device.deviceClass).toBe("A");
  });

  it("takes other chip tables", () => {
    const noTiers = { ...bundledChipRules.ios, tierMatrix: [] };
    expect(classifyDevice(ios(11.45, 3.17), devicePolicy, noTiers).deviceClass).toBe("A");
  });
});

describe("chipTierFor", () => {
  it("strips the MediaTek vendor suffix", () => {
    expect(chipTierFor(android(3.6, 1.5, "MT6769V/CZ"))).toBe("low");
  });

  it("judges an iPhone newer than the tables by its family", () => {
    expect(chipTierFor(ios(11.45, 3, "iPhone19,1"))).toBe("flagship");
  });

  it("falls back to CPU features on an unknown Android chip", () => {
    expect(chipTierFor(android(11.2, 5, "UNKNOWN1", { cpuFeatures: ["i8mm"] }))).toBe("flagship");
    expect(chipTierFor(android(11.2, 5, "UNKNOWN1", { cpuFeatures: [] }))).toBe("mid");
  });
});

describe("gpuHintFor", () => {
  it("uses the GPU on iOS 18 and later", () => {
    expect(gpuHintFor(ios(11.45, 3), devicePolicy)).toEqual({ backend: "gpu", maxGpuLayers: 99 });
    expect(
      gpuHintFor(ios(5.6, 3, "iPhone14,2", { osVersion: "17.7" }), devicePolicy),
    ).toMatchObject({
      backend: "cpu",
      reason: "os_too_old",
    });
  });

  it("stays on the CPU on Android and in emulators", () => {
    expect(gpuHintFor(android(11.2, 5), devicePolicy)).toMatchObject({ reason: "not_supported" });
    expect(
      gpuHintFor(ios(11.45, 0, "iPhone18,1", { isEmulator: true }), devicePolicy),
    ).toMatchObject({ reason: "emulator" });
  });
});

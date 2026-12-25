import { describe, expect, it } from "vitest";
import { android, GB, GiB, ios, MB } from "./device.test-support";
import { devicePolicy as policy } from "./device-policy";
import { androidFloorBytes, computeMemoryBudget } from "./memory-budget";

describe("computeMemoryBudget on iOS", () => {
  it("trusts the reading, even a low one: the app limit is real", () => {
    const budget = computeMemoryBudget(ios(11.45, 1.0), policy);
    expect(budget).toMatchObject({ source: "measured", shared: false, availableBytes: 1.0 * GB });
    expect(budget.dirtyPoolBytes).toBeCloseTo(0.5 * GB);
    expect(budget.weightsPoolBytes).toBeCloseTo(0.55 * 11.45 * GiB);
  });

  it.each([
    ["missing", undefined],
    ["zero, as on the Simulator", 0],
    ["not a number", Number.NaN],
  ])("falls back to the floor for the RAM size when the reading is %s", (_name, value) => {
    const budget = computeMemoryBudget({ ...ios(11.45, 1), availableBytes: value }, policy);
    expect(budget).toMatchObject({
      source: "floor",
      availableBytes: 3.3 * GB,
      measuredAvailableBytes: 0,
    });
  });

  it("never assumes more than the phone has", () => {
    expect(computeMemoryBudget(ios(1, 0), policy).availableBytes).toBe(1 * GiB);
  });
});

describe("computeMemoryBudget on Android", () => {
  it("ignores a 2 GB first-launch reading on a 12 GB flagship", () => {
    const budget = computeMemoryBudget(android(11.2, 2.0), policy);
    expect(budget).toMatchObject({ source: "floor", shared: true, measuredAvailableBytes: 2 * GB });
    expect(budget.availableBytes).toBeCloseTo(0.7 * 11.2 * GiB);
    expect(budget.dirtyPoolBytes).toBe(budget.weightsPoolBytes);
  });

  it("uses a reading above the floor, capped at physical RAM", () => {
    expect(computeMemoryBudget(android(11.2, 9.5), policy).availableBytes).toBe(9.5 * GB);
    expect(computeMemoryBudget(android(8, 64), policy).availableBytes).toBe(8 * GiB);
  });

  it("floors by a share of RAM, limited by the OS reserve", () => {
    expect(androidFloorBytes(3.6 * GiB, policy)).toBeCloseTo(1.8 * GiB);
    expect(androidFloorBytes(15 * GiB, policy)).toBeCloseTo(0.7 * 15 * GiB);
    expect(androidFloorBytes(2 * GiB, policy)).toBeCloseTo(2 * GiB - 1500 * MB);
    expect(androidFloorBytes(1 * GiB, policy)).toBe(0);
  });
});

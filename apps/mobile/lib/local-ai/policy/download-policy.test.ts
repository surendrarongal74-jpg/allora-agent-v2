import { describe, expect, it } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import { getModel } from "../catalog/catalog-lookup";
import { GB } from "../device/device.test-support";
import type { DownloadEnvironment } from "./download-policy";
import { decideDownload, planFirstRun, requiredFreeBytes } from "./download-policy";
import { phone } from "./policy.test-support";

const model = getModel(bundledCatalog, "gemma-4-e2b-qat");
const size = model.weights.sizeBytes;
const env = (change: Partial<DownloadEnvironment> = {}): DownloadEnvironment => ({
  network: { online: true, metered: false },
  freeStorageBytes: 64 * GB,
  bytesOnDisk: 0,
  allowMetered: false,
  ...change,
});

describe("decideDownload", () => {
  it("has nothing to do once every byte is on disk", () => {
    expect(decideDownload(model, env({ bytesOnDisk: size }))).toEqual({ kind: "installed" });
  });

  it("asks once on cellular, showing what is left to fetch, and starts once allowed", () => {
    const metered = { online: true, metered: true };
    expect(decideDownload(model, env({ network: metered, bytesOnDisk: 1000 }))).toEqual({
      kind: "confirm_metered",
      bytes: size - 1000,
    });
    expect(decideDownload(model, env({ network: metered, allowMetered: true }))).toEqual({
      kind: "start",
      bytes: size,
    });
  });

  it("says there is no space before saying the phone is offline", () => {
    const decision = decideDownload(
      model,
      env({ network: { online: false, metered: false }, freeStorageBytes: GB }),
    );
    expect(decision).toMatchObject({ kind: "blocked", reason: "storage", freeBytes: GB });
  });

  it("needs space only for the part still missing", () => {
    const half = Math.floor(size / 2);
    const freeStorageBytes = requiredFreeBytes(size - half);
    expect(decideDownload(model, env({ bytesOnDisk: half, freeStorageBytes })).kind).toBe("start");
    expect(decideDownload(model, env({ freeStorageBytes })).kind).toBe("blocked");
  });
});

describe("planFirstRun", () => {
  const firstRunEnv = (freeStorageBytes: number) => ({
    ...env({ freeStorageBytes }),
    bytesOnDisk: () => 0,
  });

  it("plans a smaller model that fits the free space and says what was wanted", () => {
    const plan = planFirstRun(phone.android16(), bundledCatalog, firstRunEnv(4.5 * GB));
    expect(plan.selection.model.id).toBe("gemma-4-e2b-qat");
    expect(plan.decision.kind).toBe("start");
    expect(plan.storageLimited?.wanted.model.id).toBe("qwen3.5-9b");
  });

  it("reports the storage block for the proper model when nothing smaller fits", () => {
    const plan = planFirstRun(phone.android16(), bundledCatalog, firstRunEnv(0.5 * GB));
    expect(plan.selection.model.id).toBe("qwen3.5-9b");
    expect(plan.decision).toMatchObject({ kind: "blocked", reason: "storage" });
  });
});

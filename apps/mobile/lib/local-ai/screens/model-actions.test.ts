import { describe, expect, it } from "vitest";
import { makeProgress } from "../engine/model-state";
import { modelActions } from "./model-actions";

describe("modelActions", () => {
  it("offers a download only for a model that fits", () => {
    expect(modelActions({ status: "not_installed" }, "runs")).toEqual(["download"]);
    expect(modelActions({ status: "not_installed" }, "too_large")).toEqual([]);
  });

  it("pauses or resumes a download, and can always cancel it", () => {
    const progress = makeProgress(10, 100);
    expect(modelActions({ status: "downloading", progress }, "runs_well")).toEqual([
      "pause",
      "cancel_download",
    ]);
    expect(
      modelActions({ status: "paused", progress, reason: "interrupted" }, "runs_well"),
    ).toEqual(["resume", "cancel_download"]);
  });

  it("offers nothing while the phone is busy checking or loading", () => {
    expect(modelActions({ status: "verifying" }, "runs_well")).toEqual([]);
    expect(modelActions({ status: "loading" }, "runs_well")).toEqual([]);
  });

  it("retries a failed load from the file on disk, and a failed download from the start", () => {
    const failedLoad = {
      status: "failed",
      reason: "out_of_memory",
      stage: "load",
      retryable: true,
      resumeTo: "installed",
    } as const;
    const failedDownload = {
      status: "failed",
      reason: "checksum_mismatch",
      stage: "verify",
      retryable: true,
      resumeTo: "not_installed",
    } as const;
    expect(modelActions(failedLoad, "runs")).toEqual(["load", "remove"]);
    expect(modelActions(failedDownload, "runs")).toEqual(["download", "remove"]);
    expect(modelActions(failedDownload, "too_large")).toEqual(["remove"]);
  });
});

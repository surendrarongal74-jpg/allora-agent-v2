import { describe, expect, it } from "vitest";
import type { ModelEvent, ModelState } from "./model-state";
import { INSTALLED, isInstalled, NOT_INSTALLED, transition } from "./model-state";

const run = (events: ModelEvent[], from: ModelState = NOT_INSTALLED) =>
  events.reduce(transition, from);

const loadedInfo = { attempt: "cpu", gpuLayers: 0, contextTokens: 4096, degraded: false } as const;

describe("transition", () => {
  it("walks a model from download to ready", () => {
    expect(
      run([
        { type: "DOWNLOAD_STARTED", receivedBytes: 0, totalBytes: 100 },
        { type: "DOWNLOAD_PROGRESS", receivedBytes: 40 },
        { type: "DOWNLOAD_COMPLETED" },
        { type: "VERIFY_PASSED" },
        { type: "LOAD_STARTED" },
        { type: "LOAD_ATTEMPT", index: 1, total: 2, kind: "cpu" },
        { type: "LOAD_SUCCEEDED", info: loadedInfo },
      ]),
    ).toEqual({ status: "ready", info: loadedInfo });
  });

  it("returns the same state for an event that does not apply", () => {
    expect(transition(INSTALLED, { type: "DOWNLOAD_PROGRESS", receivedBytes: 5 })).toBe(INSTALLED);
    expect(transition(NOT_INSTALLED, { type: "LOAD_SUCCEEDED", info: loadedInfo })).toBe(
      NOT_INSTALLED,
    );
  });

  it("never moves progress backwards", () => {
    const at60 = run([
      { type: "DOWNLOAD_STARTED", receivedBytes: 0, totalBytes: 100 },
      { type: "DOWNLOAD_PROGRESS", receivedBytes: 60 },
    ]);
    expect(transition(at60, { type: "DOWNLOAD_PROGRESS", receivedBytes: 30 })).toBe(at60);
  });

  it("pauses with its reason and progress, and resumes", () => {
    const paused = run([
      { type: "DOWNLOAD_STARTED", receivedBytes: 25, totalBytes: 100 },
      { type: "DOWNLOAD_PAUSED", reason: "metered" },
    ]);
    expect(paused).toMatchObject({
      status: "paused",
      reason: "metered",
      progress: { fraction: 0.25 },
    });
    expect(transition(paused, { type: "DOWNLOAD_RESUMED" })).toMatchObject({
      status: "downloading",
      progress: { receivedBytes: 25 },
    });
  });

  it("shows a part file found at launch as an interrupted download", () => {
    expect(run([{ type: "FOUND_PARTIAL", receivedBytes: 10, totalBytes: 40 }])).toMatchObject({
      status: "paused",
      reason: "interrupted",
    });
  });

  it("starts a failed verification over from the download", () => {
    const failed = run([
      { type: "DOWNLOAD_STARTED", receivedBytes: 0, totalBytes: 100 },
      { type: "DOWNLOAD_COMPLETED" },
      { type: "VERIFY_FAILED" },
    ]);
    expect(failed).toMatchObject({
      status: "failed",
      reason: "checksum_mismatch",
      retryable: true,
    });
    expect(transition(failed, { type: "RETRY" })).toBe(NOT_INSTALLED);
  });

  it("asks for space before a retry when storage is full", () => {
    expect(
      run([
        { type: "DOWNLOAD_STARTED", receivedBytes: 0, totalBytes: 100 },
        { type: "DOWNLOAD_FAILED", reason: "storage_full" },
      ]),
    ).toMatchObject({ status: "failed", retryable: false, resumeTo: "not_installed" });
  });

  it("retries a failed load from the installed files, but downloads a missing file again", () => {
    const outOfMemory = run(
      [{ type: "LOAD_STARTED" }, { type: "LOAD_FAILED", reason: "out_of_memory" }],
      INSTALLED,
    );
    expect(isInstalled(outOfMemory)).toBe(true);
    expect(transition(outOfMemory, { type: "RETRY" })).toBe(INSTALLED);

    const missing = run(
      [{ type: "LOAD_STARTED" }, { type: "LOAD_FAILED", reason: "file_missing" }],
      INSTALLED,
    );
    expect(missing).toMatchObject({ retryable: false, resumeTo: "not_installed" });
    expect(isInstalled(missing)).toBe(false);
  });

  it("does not remove a model while it downloads or answers", () => {
    const downloading = run([{ type: "DOWNLOAD_STARTED", receivedBytes: 0, totalBytes: 100 }]);
    expect(transition(downloading, { type: "REMOVED" })).toBe(downloading);
    const ready = run(
      [{ type: "LOAD_STARTED" }, { type: "LOAD_SUCCEEDED", info: loadedInfo }],
      INSTALLED,
    );
    expect(transition(ready, { type: "REMOVED" })).toBe(ready);
    expect(transition(ready, { type: "UNLOADED" })).toBe(INSTALLED);
  });
});

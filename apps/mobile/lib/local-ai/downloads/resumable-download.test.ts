import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { DownloadIo, FileDownloadRequest } from "./resumable-download";
import {
  DownloadFailed,
  DownloadStopped,
  downloadedBytes,
  downloadFile,
  partPath,
} from "./resumable-download";

const BODY = new Uint8Array(Array.from({ length: 100 }, (_, i) => i));
const SHA = createHash("sha256").update(BODY).digest("hex");
const WIFI = { online: true, metered: false };
const CELLULAR = { online: true, metered: true };

/** Files in memory and a server holding BODY. `ignoreRange` makes it answer every request with the whole file. */
function fakeIo(options: { ignoreRange?: boolean; failAt?: number } = {}) {
  const files = new Map<string, Uint8Array>();
  const ranges: [number, number][] = [];
  const io: DownloadIo = {
    size: async (path) => files.get(path)?.length ?? 0,
    async fetchRange({ start, end, to, onBytes }) {
      if (options.failAt !== undefined && start >= options.failAt)
        throw new Error("connection lost");
      ranges.push([start, end]);
      const bytes = options.ignoreRange ? BODY : BODY.slice(start, end + 1);
      files.set(to, bytes);
      onBytes(bytes.length);
      return bytes.length;
    },
    async append(from, to) {
      const head = files.get(to) ?? new Uint8Array();
      const tail = files.get(from) ?? new Uint8Array();
      files.set(to, new Uint8Array([...head, ...tail]));
      files.delete(from);
    },
    sha256: async (path) =>
      createHash("sha256")
        .update(files.get(path) ?? new Uint8Array())
        .digest("hex"),
    async move(from, to) {
      files.set(to, files.get(from)!);
      files.delete(from);
    },
    remove: async (path) => void files.delete(path),
  };
  return { io, files, ranges };
}

const request = (change: Partial<FileDownloadRequest> = {}): FileDownloadRequest => ({
  url: "https://models.example/model.gguf",
  destination: "file:///models/m/model.gguf",
  sizeBytes: BODY.length,
  sha256: SHA,
  signal: new AbortController().signal,
  network: async () => WIFI,
  allowMetered: false,
  pieceBytes: 30,
  ...change,
});

describe("downloadFile", () => {
  it("fetches the file in pieces and puts it in place once its hash matches", async () => {
    const { io, files, ranges } = fakeIo();
    await downloadFile(io, request());
    expect(ranges).toEqual([
      [0, 29],
      [30, 59],
      [60, 89],
      [90, 99],
    ]);
    expect(files.get("file:///models/m/model.gguf")).toEqual(BODY);
    expect(files.has(partPath("file:///models/m/model.gguf"))).toBe(false);
  });

  it("continues from the bytes already on disk after the connection dropped", async () => {
    const options: { failAt?: number } = { failAt: 60 };
    const { io, ranges } = fakeIo(options);
    await expect(downloadFile(io, request())).rejects.toThrow("connection lost");
    expect(await downloadedBytes(io, "file:///models/m/model.gguf")).toBe(60);

    options.failAt = undefined;
    await downloadFile(io, request());
    expect(ranges).toEqual([
      [0, 29],
      [30, 59],
      [60, 89],
      [90, 99],
    ]);
  });

  it("stops before fetching on cellular until the user agrees, then downloads", async () => {
    const { io, ranges } = fakeIo();
    await expect(downloadFile(io, request({ network: async () => CELLULAR }))).rejects.toEqual(
      new DownloadStopped("metered"),
    );
    expect(ranges).toEqual([]);
    await downloadFile(io, request({ network: async () => CELLULAR, allowMetered: true }));
    expect(ranges).toHaveLength(4);
  });

  it("stops when the phone moves onto cellular mid-download and keeps what it has", async () => {
    const { io } = fakeIo();
    let reads = 0;
    const network = async () => (++reads > 2 ? CELLULAR : WIFI);
    await expect(downloadFile(io, request({ network }))).rejects.toEqual(
      new DownloadStopped("metered"),
    );
    expect(await downloadedBytes(io, "file:///models/m/model.gguf")).toBe(60);
  });

  it("pauses when its signal is aborted and keeps the bytes", async () => {
    const { io } = fakeIo();
    const controller = new AbortController();
    const onProgress = (bytes: number) => {
      if (bytes >= 30) controller.abort();
    };
    await expect(
      downloadFile(io, request({ signal: controller.signal, onProgress })),
    ).rejects.toEqual(new DownloadStopped("paused"));
    expect(await downloadedBytes(io, "file:///models/m/model.gguf")).toBe(30);
  });

  it("discards a file whose hash does not match, so the next try starts over", async () => {
    const { io, files } = fakeIo();
    await expect(downloadFile(io, request({ sha256: "0".repeat(64) }))).rejects.toEqual(
      new DownloadFailed("hash_mismatch"),
    );
    expect(files.size).toBe(0);
  });

  it("refuses a server that ignores the range instead of appending the wrong bytes", async () => {
    const { io, files } = fakeIo({ ignoreRange: true });
    await expect(downloadFile(io, request())).rejects.toEqual(
      new DownloadFailed("range_not_honoured"),
    );
    expect(files.size).toBe(0);
  });
});

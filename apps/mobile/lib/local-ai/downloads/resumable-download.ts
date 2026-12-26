import type { NetworkStatus } from "../policy/download-policy";

/**
 * Downloads one model file in ranged pieces appended to `<destination>.part`. The part file only ever
 * holds a correct prefix of the file, so after a pause, a lost connection or the app being killed the
 * next call continues from its size. The file reaches `destination` only after its SHA-256 matches,
 * so a file at `destination` is always a verified one.
 */

/** The file operations the download needs; `expo-download-io.ts` is the app's. */
export type DownloadIo = {
  /** Size of the file at `path`, 0 when it does not exist. */
  size(path: string): Promise<number>;
  /** Fetches bytes `start` to `end` inclusive of `url` into `to`, replacing it, and resolves with its size. */
  fetchRange(request: {
    url: string;
    start: number;
    end: number;
    to: string;
    signal: AbortSignal;
    onBytes: (bytes: number) => void;
  }): Promise<number>;
  /** Appends the file at `from` to the file at `to`, creating `to` if needed, then deletes `from`. */
  append(from: string, to: string): Promise<void>;
  /** Lower-case hex SHA-256 of the file, read in pieces so the file never sits in memory whole. */
  sha256(path: string): Promise<string>;
  move(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
};

export type FileDownloadRequest = {
  url: string;
  destination: string;
  sizeBytes: number;
  sha256: string;
  /** Aborting it pauses the download and keeps its bytes for the next call. */
  signal: AbortSignal;
  /** Read before every piece, so a switch to cellular mid-download stops it until the user agrees. */
  network: () => Promise<NetworkStatus>;
  allowMetered: boolean;
  onProgress?: (bytes: number, total: number) => void;
  onVerifying?: () => void;
  pieceBytes?: number;
};

/** Stopped with the bytes kept; calling again continues. */
export class DownloadStopped extends Error {
  constructor(readonly reason: "paused" | "metered" | "offline") {
    super(`Download stopped: ${reason}`);
    this.name = "DownloadStopped";
  }
}

/** The bytes were discarded; calling again starts over. */
export class DownloadFailed extends Error {
  constructor(readonly reason: "hash_mismatch" | "range_not_honoured") {
    super(`Download failed: ${reason}`);
    this.name = "DownloadFailed";
  }
}

/** Small enough to pass through JavaScript on a 4 GB phone, large enough that requests stay few. */
const PIECE_BYTES = 16 * 1024 ** 2;

export const partPath = (destination: string) => `${destination}.part`;
const piecePath = (destination: string) => `${destination}.piece`;

/** Bytes on disk for this file, finished or partial; the download policy subtracts them from the size. */
export async function downloadedBytes(io: DownloadIo, destination: string): Promise<number> {
  return (await io.size(destination)) || (await io.size(partPath(destination)));
}

export async function downloadFile(io: DownloadIo, request: FileDownloadRequest): Promise<void> {
  const { destination, sizeBytes, signal } = request;
  if ((await io.size(destination)) === sizeBytes) return;
  const part = partPath(destination);
  const piece = piecePath(destination);
  const pieceBytes = request.pieceBytes ?? PIECE_BYTES;

  let have = await io.size(part);
  if (have > sizeBytes) {
    await io.remove(part);
    have = 0;
  }
  request.onProgress?.(have, sizeBytes);

  while (have < sizeBytes) {
    if (signal.aborted) throw new DownloadStopped("paused");
    const network = await request.network();
    if (!network.online) throw new DownloadStopped("offline");
    if (network.metered && !request.allowMetered) throw new DownloadStopped("metered");

    const end = Math.min(have + pieceBytes, sizeBytes) - 1;
    const start = have;
    let written: number;
    try {
      written = await io.fetchRange({
        url: request.url,
        start,
        end,
        to: piece,
        signal,
        onBytes: (bytes) => request.onProgress?.(start + bytes, sizeBytes),
      });
    } catch (error) {
      if (signal.aborted) throw new DownloadStopped("paused");
      throw error;
    }
    if (written !== end - start + 1) {
      // A server that ignores Range sends the whole file from byte 0; appending it would corrupt the part.
      await io.remove(piece);
      throw new DownloadFailed("range_not_honoured");
    }
    await io.append(piece, part);
    have += written;
    request.onProgress?.(have, sizeBytes);
  }

  request.onVerifying?.();
  if ((await io.sha256(part)) !== request.sha256) {
    await io.remove(part);
    throw new DownloadFailed("hash_mismatch");
  }
  await io.move(part, destination);
}

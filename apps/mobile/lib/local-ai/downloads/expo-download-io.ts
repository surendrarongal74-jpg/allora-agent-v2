import { File } from "expo-file-system";
import type { DownloadIo } from "./resumable-download";

/** The download's file operations on the phone, through expo-file-system. Paths are `file://` URIs. */
export const expoDownloadIo: DownloadIo = {
  async size(path) {
    const file = new File(path);
    return file.exists ? file.size : 0;
  },

  async fetchRange({ url, start, end, to, signal, onBytes }) {
    const file = await File.downloadFileAsync(url, new File(to), {
      headers: { Range: `bytes=${start}-${end}` },
      idempotent: true,
      signal,
      onProgress: ({ bytesWritten }) => onBytes(bytesWritten),
    });
    return file.size;
  },

  async append(from, to) {
    const source = new File(from);
    const target = new File(to);
    if (!target.exists) target.create({ intermediates: true });
    await target.write(await source.bytes(), { append: true });
    source.delete();
  },

  sha256: (path) => new File(path).digest("SHA-256"),

  async move(from, to) {
    await new File(from).move(new File(to), { overwrite: true });
  },

  async remove(path) {
    const file = new File(path);
    if (file.exists) file.delete();
  },
};

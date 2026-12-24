import { Directory, File, FileMode, Paths } from "expo-file-system";
import { fileUrl, localFileName } from "../catalog/catalog-lookup";
import type { CatalogModel } from "../catalog/catalog-types";
import type { NetworkStatus } from "../policy/download-policy";
import { expoDownloadIo } from "./expo-download-io";
import { downloadedBytes, downloadFile } from "./resumable-download";

/** Where each model's files live on the phone: `<documents>/local-ai/models/<modelId>/`. */
export function modelDirectory(modelId: string): Directory {
  return new Directory(Paths.document, "local-ai", "models", modelId);
}

/** The verified weights file the runtime loads; it exists only once the download checked out. */
export function modelWeightsPath(model: CatalogModel): string {
  return `${modelDirectory(model.id).uri.replace(/\/$/, "")}/${localFileName(model.weights)}`;
}

/** Whether the model's weights are on the phone. A file at that path is only ever a verified one. */
export async function isModelInstalled(model: CatalogModel): Promise<boolean> {
  return (await expoDownloadIo.size(modelWeightsPath(model))) === model.weights.sizeBytes;
}

/** Bytes of the model already on the phone, complete or partial. */
export function modelBytesOnDisk(model: CatalogModel): Promise<number> {
  return downloadedBytes(expoDownloadIo, modelWeightsPath(model));
}

export type ModelDownloadOptions = {
  signal: AbortSignal;
  network: () => Promise<NetworkStatus>;
  /** The user agreed to use cellular data for this download. */
  allowMetered: boolean;
  onProgress?: (bytes: number, total: number) => void;
  onVerifying?: () => void;
};

/** Downloads, or continues downloading, the model's weights and checks them against the catalogue's hash. */
export async function downloadModel(
  model: CatalogModel,
  options: ModelDownloadOptions,
): Promise<string> {
  const directory = modelDirectory(model.id);
  if (!directory.exists) directory.create({ intermediates: true });
  const destination = modelWeightsPath(model);
  await downloadFile(expoDownloadIo, {
    ...options,
    url: fileUrl(model.weights),
    destination,
    sizeBytes: model.weights.sizeBytes,
    sha256: model.weights.sha256,
  });
  return destination;
}

/** The first `length` bytes of the model's weights, or fewer when the file is shorter. */
export async function readModelHeader(model: CatalogModel, length: number): Promise<Uint8Array> {
  const handle = new File(modelWeightsPath(model)).open(FileMode.ReadOnly);
  try {
    return await handle.readBytes(length);
  } finally {
    handle.close();
  }
}

/** Deletes the model's files, finished and partial. */
export function removeModelFiles(modelId: string): void {
  const directory = modelDirectory(modelId);
  if (directory.exists) directory.delete();
}

/** The model files the engine works with; tests give it their own. */
export type ModelFiles = {
  isInstalled(model: CatalogModel): Promise<boolean>;
  bytesOnDisk(model: CatalogModel): Promise<number>;
  weightsPath(model: CatalogModel): string;
  readHeader(model: CatalogModel, length: number): Promise<Uint8Array>;
  download(model: CatalogModel, options: ModelDownloadOptions): Promise<string>;
  remove(modelId: string): void;
};

export const phoneModelFiles: ModelFiles = {
  isInstalled: isModelInstalled,
  bytesOnDisk: modelBytesOnDisk,
  weightsPath: modelWeightsPath,
  readHeader: readModelHeader,
  download: downloadModel,
  remove: removeModelFiles,
};

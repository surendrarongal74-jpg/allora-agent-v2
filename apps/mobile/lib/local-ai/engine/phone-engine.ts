import * as Application from "expo-application";
import { Directory, Paths } from "expo-file-system";
import { bestEffort } from "@rakazo/logging/best-effort";
import { bundledCatalog } from "../catalog/bundled-catalog";
import { getModel } from "../catalog/catalog-lookup";
import type { Catalog } from "../catalog/catalog-types";
import { classifyDevice } from "../device/classify-device";
import type { DeviceProfile } from "../device/device-types";
import { watchMemoryPressure } from "../device/memory-pressure";
import { readDeviceSnapshot } from "../device/read-device-snapshot";
import { openExpoModelFile } from "../downloads/expo-model-file";
import { phoneModelFiles } from "../downloads/model-download";
import { readNetworkStatus } from "../downloads/network-status";
import type { DownloadDecision } from "../policy/download-policy";
import { decideDownload } from "../policy/download-policy";
import { loadLocalModelRuntime } from "../providers/load-local-model-runtime";
import { fileLocalStore } from "./local-store";
import type { CrashRecovery } from "./model-engine";
import { LocalModelEngine } from "./model-engine";

/** The engine this phone runs, with what it was built from. */
export type PhoneModels = {
  engine: LocalModelEngine;
  catalog: Catalog;
  profile: DeviceProfile;
  /** Set when the app died in native code last time with a local model. */
  recovery: CrashRecovery | null;
  /** Whether the model's download may start now, read fresh: free space and network change. */
  decideDownload(modelId: string, allowMetered: boolean): Promise<DownloadDecision>;
};

/**
 * Builds and starts the engine for this phone. Resolves null where the hardware module is not built
 * in (web, Expo Go), where local AI cannot run.
 */
export async function openPhoneModels(): Promise<PhoneModels | null> {
  const snapshot = await readDeviceSnapshot();
  if (!snapshot) return null;
  const profile = classifyDevice(snapshot);
  const catalog = bundledCatalog;
  const engine = new LocalModelEngine({
    catalog,
    profile,
    store: fileLocalStore,
    files: phoneModelFiles,
    runtime: loadLocalModelRuntime,
    openFile: openExpoModelFile,
    readSnapshot: readDeviceSnapshot,
    network: readNetworkStatus,
    runtimeVersion: [
      Application.nativeApplicationVersion,
      Application.nativeBuildVersion,
      snapshot.platform,
      snapshot.osVersion,
    ].join("/"),
  });
  const recovery = await engine.start();
  // The engine lives as long as the app, so this listener does too.
  watchMemoryPressure(
    () => void bestEffort("free the local model for memory", engine.releaseForMemory()),
  );
  return {
    engine,
    catalog,
    profile,
    recovery,
    async decideDownload(modelId, allowMetered) {
      const model = getModel(catalog, modelId);
      const [fresh, network, bytesOnDisk] = await Promise.all([
        readDeviceSnapshot(),
        readNetworkStatus(),
        phoneModelFiles.bytesOnDisk(model),
      ]);
      return decideDownload(model, {
        network,
        freeStorageBytes: fresh?.freeStorageBytes ?? null,
        bytesOnDisk,
        allowMetered,
      });
    },
  };
}

/**
 * Removes every model and everything the engine kept: `<documents>/local-ai/`. The engine is spent
 * afterwards; open a new one.
 */
export async function removeLocalData(phone: PhoneModels): Promise<void> {
  for (const model of phone.catalog.models) await phone.engine.remove(model.id);
  const directory = new Directory(Paths.document, "local-ai");
  if (directory.exists) directory.delete();
}

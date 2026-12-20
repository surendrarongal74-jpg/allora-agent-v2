import type { Catalog, CatalogModel } from "../catalog/catalog-types";
import type { DeviceProfile } from "../device/device-types";
import type { ModelChoice, Selection, SelectionHistory } from "./select-model";
import { selectModel } from "./select-model";

/**
 * Whether a model download may start now. Storage is checked before the network, so "no space" is
 * said first; cellular asks once, showing the size, before any byte is fetched.
 */

export type NetworkStatus = {
  online: boolean;
  /** Cellular, or a Wi-Fi network the phone marks as billed by volume. */
  metered: boolean;
};

export type DownloadDecision =
  | { kind: "installed" }
  | { kind: "start"; bytes: number }
  | { kind: "confirm_metered"; bytes: number }
  | { kind: "blocked"; reason: "offline"; bytes: number }
  | { kind: "blocked"; reason: "storage"; bytes: number; neededBytes: number; freeBytes: number };

export type DownloadEnvironment = {
  network: NetworkStatus;
  /** Null when the free-space read failed: storage is then not checked. */
  freeStorageBytes: number | null;
  /** Bytes of the model already on disk, complete or partial. */
  bytesOnDisk: number;
  /** The user already agreed to use cellular data for this download. */
  allowMetered: boolean;
};

/** Space kept free beyond the download itself, so the phone is never filled to the last byte. */
const STORAGE_MARGIN_BYTES = 500 * 1024 ** 2;
const STORAGE_MARGIN_FRACTION = 0.1;

export function requiredFreeBytes(bytes: number): number {
  return bytes + Math.max(STORAGE_MARGIN_BYTES, bytes * STORAGE_MARGIN_FRACTION);
}

export function decideDownload(model: CatalogModel, env: DownloadEnvironment): DownloadDecision {
  const bytes = Math.max(0, model.weights.sizeBytes - env.bytesOnDisk);
  if (bytes === 0) return { kind: "installed" };
  if (env.freeStorageBytes !== null) {
    const neededBytes = requiredFreeBytes(bytes);
    if (env.freeStorageBytes < neededBytes) {
      return {
        kind: "blocked",
        reason: "storage",
        bytes,
        neededBytes,
        freeBytes: env.freeStorageBytes,
      };
    }
  }
  if (!env.network.online) return { kind: "blocked", reason: "offline", bytes };
  if (env.network.metered && !env.allowMetered) return { kind: "confirm_metered", bytes };
  return { kind: "start", bytes };
}

export type FirstRunPlan = {
  selection: Selection;
  decision: DownloadDecision;
  /** The phone's proper model did not fit the free space, so a smaller one was planned instead. */
  storageLimited?: { wanted: ModelChoice; neededBytes: number; freeBytes: number };
};

/**
 * Picks the model, then makes sure it can be stored. When the free space is too small, walks further
 * down the ladder to one that fits on disk rather than stopping the user at a storage error.
 */
export function planFirstRun(
  profile: DeviceProfile,
  catalog: Catalog,
  env: Omit<DownloadEnvironment, "bytesOnDisk"> & { bytesOnDisk: (model: CatalogModel) => number },
  history: SelectionHistory = {},
): FirstRunPlan {
  const decide = (model: CatalogModel) =>
    decideDownload(model, { ...env, bytesOnDisk: env.bytesOnDisk(model) });
  const first = selectModel(profile, catalog, history);
  let selection = first;
  let decision = decide(selection.model);
  let storageLimited: FirstRunPlan["storageLimited"];
  let working = history;

  while (decision.kind === "blocked" && decision.reason === "storage") {
    storageLimited ??= {
      wanted: first,
      neededBytes: decision.neededBytes,
      freeBytes: decision.freeBytes,
    };
    working = { ...working, demoted: { ...working.demoted, [selection.model.id]: "storage" } };
    const next = selectModel(profile, catalog, working);
    if (next.model.weights.sizeBytes >= selection.model.weights.sizeBytes) {
      return { selection: first, decision: decide(first.model) };
    }
    selection = next;
    decision = decide(selection.model);
  }
  return { selection, decision, storageLimited };
}

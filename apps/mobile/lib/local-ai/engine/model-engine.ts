import { bestEffort } from "@rakazo/logging/best-effort";
import { z } from "zod";
import { getModel } from "../catalog/catalog-lookup";
import type { Catalog, CatalogModel } from "../catalog/catalog-types";
import { devicePolicy } from "../device/device-policy";
import type { DeviceProfile, DeviceSnapshot, MemoryBudget } from "../device/device-types";
import { computeMemoryBudget } from "../device/memory-budget";
import type { ModelFiles } from "../downloads/model-download";
import { DownloadFailed, DownloadStopped } from "../downloads/resumable-download";
import type { CalibrationVerdict, SpeedRecord, SpeedRecords } from "../policy/calibration";
import { judgeCalibration, SpeedMeter, speedRecordsSchema } from "../policy/calibration";
import type { NetworkStatus } from "../policy/download-policy";
import type { AttemptKind } from "../policy/init-chain";
import { InitChainError, planInitAttempts, runInitChain } from "../policy/init-chain";
import { InsufficientMemory, planLoadContext } from "../policy/load-preflight";
import type { LowMemoryAction, MemoryPressure } from "../policy/low-memory";
import { reactToLowMemory } from "../policy/low-memory";
import type { DemotionReason, ModelChoice, SelectionHistory } from "../policy/select-model";
import { bestChoiceFor, selectModel } from "../policy/select-model";
import { InferenceFailed, LocalInference } from "../runtime/local-inference";
import type {
  LocalGenerateRequest,
  LocalGenerateResult,
  LocalModelRuntime,
} from "../runtime/local-model-runtime";
import type { OpenModelFile } from "../runtime/model-file";
import { InvalidModelFile, inspectModelFile } from "../runtime/model-file";
import { LoadJournal } from "./load-journal";
import type { LocalStore } from "./local-store";
import type { FailureReason, LoadedInfo, ModelEvent, ModelState, ModelStatus } from "./model-state";
import { NOT_INSTALLED, transition } from "./model-state";

/**
 * Runs the local models on this phone: keeps each model's state, downloads, loads with the safest
 * setting that works, and recovers from a crash in native code on the next launch. Screens read
 * `stateOf` and call the actions; they never decide policy.
 */

export type LocalModelEngineOptions = {
  catalog: Catalog;
  profile: DeviceProfile;
  store: LocalStore;
  files: ModelFiles;
  runtime: () => Promise<LocalModelRuntime>;
  /** Opens a weights file for the check made before every load. */
  openFile: OpenModelFile;
  /** Reads the phone again right before a load, since free memory changes. Launch values otherwise. */
  readSnapshot?: () => Promise<DeviceSnapshot | null>;
  network: () => Promise<NetworkStatus>;
  /** App build and OS version. When either changes, earlier crashes are forgotten. */
  runtimeVersion: string;
  /** Clock for speed measurement and memory-pressure windows; tests pass their own. */
  now?: () => number;
};

/** A model measured under the speed floor: offered a smaller one once, never picked automatically again. */
export type SlowModelNotice = {
  modelId: string;
  tokensPerSecond: number;
  floor: number;
  offerModelId: string | null;
};

/** Memory ran out twice in a short time, so the phone moved to a smaller model. */
export type LowMemoryNotice = { from: string; to: string };

/** The app died in native code last time, while loading or answering with this model. */
export type CrashRecovery = {
  modelId: string;
  /** No safer setting was left, so the model is no longer picked automatically. */
  demoted: boolean;
};

export type LoadOutcome =
  | { kind: "loaded"; info: LoadedInfo }
  | {
      kind: "failed";
      reason: FailureReason;
      /** For a model picked automatically: the smaller model to use in its place. */
      fallback?: string;
    }
  | { kind: "not_installed"; status: ModelStatus };

const DEMOTED = "demoted";
const SPEEDS = "speeds";
/** Every weights file the runtime reads starts with these four ASCII bytes: "GGUF". */
const MODEL_MAGIC = [0x47, 0x47, 0x55, 0x46];
const demotedSchema = z.record(
  z.string(),
  z.enum(["too_slow", "low_memory", "load_failed", "crashed", "storage"]),
);

type Loaded = { modelId: string; attempt: AttemptKind };

export type LoadRequestOptions = {
  /** The phone picked this model by itself; see `load`. */
  automatic?: boolean;
  /** The context asked for. It is kept within the model's limits and shrunk to what memory allows. */
  contextTokens?: number;
};

export class LocalModelEngine {
  private readonly states = new Map<string, ModelState>();
  private readonly listeners = new Set<() => void>();
  private readonly downloads = new Map<
    string,
    { controller: AbortController; done: Promise<void> }
  >();
  private readonly journal: LoadJournal;
  private readonly inference: LocalInference;
  private demoted: Partial<Record<string, DemotionReason>> = {};
  private loaded: Loaded | null = null;
  private answering = false;
  private inFront = true;
  private changes = 0;
  private speeds: SpeedRecords = {};
  private meter: { modelId: string; meter: SpeedMeter } | null = null;
  private releases: number[] = [];
  private slowNotice: SlowModelNotice | null = null;
  private memoryNotice: LowMemoryNotice | null = null;

  constructor(private readonly options: LocalModelEngineOptions) {
    this.journal = new LoadJournal(options.store);
    this.inference = new LocalInference({ runtime: options.runtime, openFile: options.openFile });
  }

  stateOf(modelId: string): ModelState {
    return this.states.get(modelId) ?? NOT_INSTALLED;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Grows with every state change, so a screen can tell when to redraw. */
  get revision(): number {
    return this.changes;
  }

  history(): SelectionHistory {
    return { demoted: { ...this.demoted } };
  }

  /** The speed measured for this model on this phone, kept between launches. */
  speedOf(modelId: string): SpeedRecord | undefined {
    return this.speeds[modelId];
  }

  /** Every measured speed, for the model store's labels. */
  measuredSpeeds(): SpeedRecords {
    return { ...this.speeds };
  }

  /** Set once when a model is measured under the floor; the chat shows it and calls `dismissNotices`. */
  get slowModelNotice(): SlowModelNotice | null {
    return this.slowNotice;
  }

  get lowMemoryNotice(): LowMemoryNotice | null {
    return this.memoryNotice;
  }

  dismissNotices(): void {
    if (!this.slowNotice && !this.memoryNotice) return;
    this.slowNotice = null;
    this.memoryNotice = null;
    this.changed();
  }

  get loadedModelId(): string | null {
    return this.loaded?.modelId ?? null;
  }

  /** Call once at launch, before anything is loaded. */
  async start(): Promise<CrashRecovery | null> {
    this.demoted = await this.readDemotions();
    this.speeds = await this.readSpeeds();
    const crash = await this.journal.recoverFromCrash();
    if (await this.journal.resetIfChanged(this.options.runtimeVersion)) {
      this.demoted = Object.fromEntries(
        Object.entries(this.demoted).filter(([, reason]) => reason !== "crashed"),
      );
      await this.saveDemotions();
    }

    let recovery: CrashRecovery | null = null;
    if (crash && this.options.catalog.models.some((m) => m.id === crash.modelId)) {
      const left = planInitAttempts(
        this.options.profile,
        this.choiceFor(crash.modelId),
        this.options.catalog.policy,
        { crashed: await this.journal.crashedKinds(crash.modelId) },
      );
      if (left.length === 0) await this.demote(crash.modelId, "crashed");
      recovery = { modelId: crash.modelId, demoted: left.length === 0 };
    }

    for (const model of this.options.catalog.models) {
      if (await this.options.files.isInstalled(model)) {
        this.dispatch(model.id, { type: "FOUND_ON_DISK" });
        continue;
      }
      const receivedBytes = await this.options.files.bytesOnDisk(model);
      if (receivedBytes > 0) {
        this.dispatch(model.id, {
          type: "FOUND_PARTIAL",
          receivedBytes,
          totalBytes: model.weights.sizeBytes,
        });
      }
    }
    return recovery;
  }

  /** Starts or continues the download. Resolves when it has finished, paused or failed. */
  async download(modelId: string, { allowMetered = false } = {}): Promise<void> {
    if (this.downloads.has(modelId)) return;
    const model = getModel(this.options.catalog, modelId);
    const before = this.stateOf(modelId);
    if (before.status === "failed" && before.resumeTo === "not_installed") {
      this.dispatch(modelId, { type: "RETRY" });
    }
    const state = this.stateOf(modelId);
    if (state.status === "paused") {
      this.dispatch(modelId, { type: "DOWNLOAD_RESUMED" });
    } else if (state.status === "not_installed") {
      this.dispatch(modelId, {
        type: "DOWNLOAD_STARTED",
        receivedBytes: await this.options.files.bytesOnDisk(model),
        totalBytes: model.weights.sizeBytes,
      });
    } else {
      return;
    }
    const controller = new AbortController();
    const done = this.runDownload(model, controller.signal, allowMetered);
    this.downloads.set(modelId, { controller, done });
    try {
      await done;
    } finally {
      this.downloads.delete(modelId);
    }
  }

  /** Stops the download and keeps its bytes. */
  pause(modelId: string): void {
    this.downloads.get(modelId)?.controller.abort();
  }

  /** Stops the download and deletes what it fetched. */
  async cancel(modelId: string): Promise<void> {
    const running = this.downloads.get(modelId);
    running?.controller.abort();
    await running?.done;
    this.options.files.remove(modelId);
    this.dispatch(modelId, { type: "DOWNLOAD_CANCELLED" });
    // Verification cannot be interrupted, so a download may have finished meanwhile.
    this.dispatch(modelId, { type: "REMOVED" });
  }

  async remove(modelId: string): Promise<void> {
    const status = this.stateOf(modelId).status;
    if (status === "downloading" || status === "paused") return this.cancel(modelId);
    if (this.loaded?.modelId === modelId) await this.unload();
    this.options.files.remove(modelId);
    this.dispatch(modelId, { type: "REMOVED" });
  }

  /**
   * Loads the model, stepping down to safer settings until one works. `automatic` marks the model
   * the phone picked by itself: if no setting works it is demoted and the next smaller one returned.
   */
  async load(modelId: string, request: LoadRequestOptions = {}): Promise<LoadOutcome> {
    const { automatic = false } = request;
    const model = getModel(this.options.catalog, modelId);
    const before = this.stateOf(modelId);
    if (before.status === "ready") return { kind: "loaded", info: before.info };
    if (before.status === "failed" && before.resumeTo === "installed") {
      this.dispatch(modelId, { type: "RETRY" });
    }
    const status = this.stateOf(modelId).status;
    if (status !== "installed") return { kind: "not_installed", status };
    if (!(await this.options.files.isInstalled(model))) {
      this.dispatch(modelId, { type: "LOAD_FAILED", reason: "file_missing" });
      return { kind: "failed", reason: "file_missing" };
    }
    if (!(await this.hasModelHeader(model))) {
      this.dispatch(modelId, { type: "LOAD_FAILED", reason: "invalid_file" });
      return { kind: "failed", reason: "invalid_file" };
    }
    if (this.loaded) await this.unload();

    this.dispatch(modelId, { type: "LOAD_STARTED" });
    const { profile, catalog } = this.options;
    const path = this.options.files.weightsPath(model);
    try {
      await inspectModelFile(this.options.openFile, path, {
        expectedBytes: model.weights.sizeBytes,
      });
    } catch (error) {
      if (!(error instanceof InvalidModelFile)) throw error;
      // A file that is not the model it should be cannot be repaired here: download it again.
      this.options.files.remove(modelId);
      this.dispatch(modelId, {
        type: "LOAD_FAILED",
        reason: "invalid_file",
        detail: error.message,
      });
      return { kind: "failed", reason: "invalid_file" };
    }

    let contextSize: number;
    try {
      contextSize = planLoadContext(
        model,
        request.contextTokens ?? this.choiceFor(modelId).contextSize,
        await this.freshBudget(),
        catalog.policy,
      );
    } catch (error) {
      if (!(error instanceof InsufficientMemory)) throw error;
      this.dispatch(modelId, {
        type: "LOAD_FAILED",
        reason: "out_of_memory",
        detail: error.message,
      });
      return { kind: "failed", reason: "out_of_memory" };
    }

    const choice = { model, contextSize };
    const crashed = await this.journal.crashedKinds(modelId);
    const attempts = planInitAttempts(profile, choice, catalog.policy, { crashed });
    const best = planInitAttempts(profile, choice, catalog.policy)[0];
    try {
      const result = await runInitChain({
        modelId,
        attempts,
        journal: this.journal,
        load: (attempt, signal) =>
          this.inference.load(path, {
            ...attempt.options,
            expectedBytes: model.weights.sizeBytes,
            // The chain steps down itself, and journals each step.
            fallbackToCpu: false,
            signal,
          }),
        release: () => this.inference.unload(),
        onAttempt: (attempt, index, total) =>
          this.dispatch(modelId, { type: "LOAD_ATTEMPT", index, total, kind: attempt.kind }),
      });
      const { kind } = result.attempt;
      this.loaded = { modelId, attempt: kind };
      // Measure the first answers of a model this phone has not timed yet (AntiChat's calibration).
      this.meter = this.speeds[modelId]
        ? null
        : { modelId, meter: new SpeedMeter(catalog.policy.calibrationSeconds, this.now) };
      const info: LoadedInfo = {
        attempt: kind,
        gpuLayers: result.handle.options.gpuLayers,
        contextTokens: result.handle.options.contextTokens,
        degraded: kind !== best?.kind,
      };
      this.dispatch(modelId, { type: "LOAD_SUCCEEDED", info });
      return { kind: "loaded", info };
    } catch (error) {
      const reason =
        error instanceof InitChainError && error.reason === "out_of_memory"
          ? "out_of_memory"
          : "load_failed";
      const detail = error instanceof Error ? error.message : String(error);
      this.dispatch(modelId, { type: "LOAD_FAILED", reason, detail });
      if (!automatic) return { kind: "failed", reason };
      await this.demote(modelId, "load_failed");
      const next = selectModel(profile, catalog, this.history()).model.id;
      return { kind: "failed", reason, fallback: next === modelId ? undefined : next };
    }
  }

  async unload(): Promise<void> {
    const loaded = this.loaded;
    if (!loaded) return;
    this.loaded = null;
    if (this.answering) await this.journal.finish();
    await this.inference.unload();
    this.dispatch(loaded.modelId, { type: "UNLOADED" });
  }

  /**
   * Answers with the loaded model. The answer is marked in the load journal while the app is in
   * front, so a native crash while answering steps down the same way as one while loading.
   */
  async generate(
    request: LocalGenerateRequest,
    onText: (text: string) => void,
  ): Promise<LocalGenerateResult> {
    const loaded = this.loaded;
    if (!loaded) throw new Error("No local model is loaded");
    this.answering = true;
    await this.markAnswer();
    const meter = this.meter?.modelId === loaded.modelId ? this.meter.meter : null;
    const counted = meter
      ? (text: string) => {
          meter.onTokens(1);
          onText(text);
        }
      : onText;
    try {
      const stream = this.inference.generate(request.messages, {
        maxTokens: request.maxTokens,
        temperature: request.temperature,
        stop: request.stop,
        signal: request.signal,
        // Timing (speed, first token) and stopping on a piece need it as native code delivers it.
        onText: counted,
      });
      return await stream.result;
    } catch (error) {
      // The model was released after the failure; show it as unloaded so it can be loaded again.
      if (error instanceof InferenceFailed && this.loaded === loaded) {
        this.loaded = null;
        this.dispatch(loaded.modelId, { type: "UNLOADED" });
      }
      throw error;
    } finally {
      this.answering = false;
      meter?.endSegment();
      await this.journal.finish();
      if (meter?.done) await this.finishCalibration(loaded.modelId, meter);
    }
  }

  /** The app is in front, as last told by `setForeground`. */
  get inForeground(): boolean {
    return this.inFront;
  }

  /**
   * The OS is short of memory. Frees what `reactToLowMemory` says, in its order; a chat model released
   * twice inside its window is no longer picked automatically and the next smaller one is named.
   * The caller has already stopped any answer being written.
   */
  async relieveMemoryPressure(level: MemoryPressure = "critical"): Promise<LowMemoryAction[]> {
    const now = this.now();
    const actions = reactToLowMemory(
      {
        level,
        loadedModelId: this.loaded?.modelId ?? null,
        projectorLoaded: false,
        generating: false,
        aux: [],
        recentReleases: this.releases,
        now,
      },
      this.options.catalog,
    );
    for (const action of actions) {
      if (action.type === "release_model") {
        this.releases = [...this.releases.filter((at) => now - at <= 10 * 60 * 1000), now];
        await this.unload();
      } else if (action.type === "demote") {
        await this.demote(action.from, "low_memory");
        this.memoryNotice = { from: action.from, to: action.to };
        this.changed();
      }
    }
    return actions;
  }

  private get now(): () => number {
    return this.options.now ?? Date.now;
  }

  private async finishCalibration(modelId: string, meter: SpeedMeter): Promise<void> {
    if (this.meter?.meter === meter) this.meter = null;
    const { catalog } = this.options;
    const previous = this.speeds[modelId];
    const verdict: CalibrationVerdict = judgeCalibration(
      meter.sample(),
      modelId,
      catalog,
      previous,
    );
    if (verdict.verdict === "inconclusive") return;
    const offer = verdict.verdict === "too_slow" ? verdict.offerModelId : null;
    this.speeds[modelId] = {
      tokensPerSecond: verdict.tokensPerSecond,
      measuredAt: this.now(),
      slowOfferShown: Boolean(previous?.slowOfferShown || offer !== null),
    };
    await bestEffort(
      "save model speeds",
      this.options.store.set(SPEEDS, JSON.stringify(this.speeds)),
    );
    if (verdict.verdict === "too_slow") {
      // Still selectable by hand; only the automatic pick passes it over from now on.
      await this.demote(modelId, "too_slow");
      this.slowNotice = {
        modelId,
        tokensPerSecond: verdict.tokensPerSecond,
        floor: verdict.floor,
        offerModelId: offer,
      };
    }
    this.changed();
  }

  private async readSpeeds(): Promise<SpeedRecords> {
    const raw = await bestEffort("read model speeds", this.options.store.get(SPEEDS));
    if (!raw) return {};
    try {
      const parsed = speedRecordsSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : {};
    } catch (error) {
      if (error instanceof SyntaxError) return {};
      throw error;
    }
  }

  private changed(): void {
    this.changes += 1;
    for (const listener of this.listeners) listener();
  }

  /**
   * The app came to the front or left it. Being closed in the background (swiped away, or memory
   * reclaimed by the OS) is not a crash, so an answer is only marked while the app is in front.
   */

  async setForeground(inFront: boolean): Promise<void> {
    this.inFront = inFront;
    if (inFront) await this.markAnswer();
    else await this.journal.finish();
  }

  private async markAnswer(): Promise<void> {
    if (this.answering && this.inFront && this.loaded) {
      await this.journal.begin(this.loaded.modelId, this.loaded.attempt);
    }
  }

  private async hasModelHeader(model: CatalogModel): Promise<boolean> {
    const header = await this.options.files.readHeader(model, MODEL_MAGIC.length);
    return MODEL_MAGIC.every((byte, index) => header[index] === byte);
  }

  private async freshBudget(): Promise<MemoryBudget> {
    const snapshot = this.options.readSnapshot
      ? await bestEffort("read the phone's memory before loading", this.options.readSnapshot())
      : null;
    return snapshot ? computeMemoryBudget(snapshot, devicePolicy) : this.options.profile.budget;
  }

  private choiceFor(modelId: string): Pick<ModelChoice, "model" | "contextSize"> {
    const { catalog, profile } = this.options;
    const model = getModel(catalog, modelId);
    return (
      bestChoiceFor(model, profile, catalog) ?? {
        model,
        contextSize: catalog.policy.minContextSize,
      }
    );
  }

  private async runDownload(
    model: CatalogModel,
    signal: AbortSignal,
    allowMetered: boolean,
  ): Promise<void> {
    try {
      await this.options.files.download(model, {
        signal,
        allowMetered,
        network: this.options.network,
        onProgress: (receivedBytes) =>
          this.dispatch(model.id, { type: "DOWNLOAD_PROGRESS", receivedBytes }),
        onVerifying: () => this.dispatch(model.id, { type: "DOWNLOAD_COMPLETED" }),
      });
      // A file already complete on disk skips straight past verification.
      this.dispatch(model.id, { type: "DOWNLOAD_COMPLETED" });
      this.dispatch(model.id, { type: "VERIFY_PASSED" });
    } catch (error) {
      this.dispatch(model.id, downloadFailureEvent(error));
    }
  }

  private async demote(modelId: string, reason: DemotionReason): Promise<void> {
    this.demoted[modelId] = reason;
    await this.saveDemotions();
  }

  private async readDemotions(): Promise<Partial<Record<string, DemotionReason>>> {
    const raw = await bestEffort("read demoted models", this.options.store.get(DEMOTED));
    if (!raw) return {};
    try {
      const parsed = demotedSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : {};
    } catch (error) {
      if (error instanceof SyntaxError) return {};
      throw error;
    }
  }

  private saveDemotions(): Promise<unknown> {
    return bestEffort(
      "save demoted models",
      this.options.store.set(DEMOTED, JSON.stringify(this.demoted)),
    );
  }

  private dispatch(modelId: string, event: ModelEvent): void {
    const before = this.stateOf(modelId);
    const after = transition(before, event);
    if (after === before) return;
    this.states.set(modelId, after);
    this.changes += 1;
    for (const listener of this.listeners) listener();
  }
}

const NO_SPACE = /no space|ENOSPC|disk full|storage full/i;

function downloadFailureEvent(error: unknown): ModelEvent {
  if (error instanceof DownloadStopped) {
    return { type: "DOWNLOAD_PAUSED", reason: error.reason === "paused" ? "user" : error.reason };
  }
  if (error instanceof DownloadFailed && error.reason === "hash_mismatch") {
    return { type: "VERIFY_FAILED" };
  }
  const detail = error instanceof Error ? error.message : String(error);
  return {
    type: "DOWNLOAD_FAILED",
    reason: NO_SPACE.test(detail) ? "storage_full" : "download_failed",
    detail,
  };
}

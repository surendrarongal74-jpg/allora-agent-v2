import { findModel } from "../catalog/catalog-lookup";
import type { Catalog } from "../catalog/catalog-types";
import type { DeviceProfile } from "../device/device-types";
import type { LocalModelEngine } from "../engine/model-engine";
import { isInstalled } from "../engine/model-state";
import { bestChoiceFor } from "../policy/select-model";
import type { LocalChatMessage } from "../runtime/local-model-runtime";
import type { LocalModelCapabilities } from "./capabilities";
import { capabilitiesOf } from "./capabilities";
import { fitToContext } from "./context-window";
import type { Conversation, ConversationStore } from "./conversation-store";
import { newConversation } from "./conversation-store";
import type { RefusedToolCall } from "./tool-gate";
import { gateModelOutput } from "./tool-gate";

export type LocalChatErrorCode =
  | "not_installed"
  | "insufficient_memory"
  | "invalid_file"
  | "load_failed"
  | "generation_failed"
  | "timeout";

export class LocalChatError extends Error {
  constructor(
    readonly code: LocalChatErrorCode,
    message: string = code,
  ) {
    super(message);
    this.name = "LocalChatError";
  }
}

type ChatEngine = Pick<
  LocalModelEngine,
  "stateOf" | "load" | "unload" | "generate" | "loadedModelId"
>;

export type LocalChatSessionOptions = {
  engine: ChatEngine;
  catalog: Catalog;
  profile: DeviceProfile;
  store: ConversationStore;
  conversationId: string;
  /** An answer still running after this long is stopped. */
  timeoutMs?: number;
  replyTokens?: number;
  temperature?: number;
  now?: () => number;
};

export type LocalReply = {
  text: string;
  /** The user stopped the answer before the model finished. */
  stopped: boolean;
  refusedToolCalls: RefusedToolCall[];
};

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_REPLY_TOKENS = 1024;
const DEFAULT_TEMPERATURE = 0.7;

/** One conversation answered by a model on this phone. Nothing it does reaches the network. */
export class LocalChatSession {
  private modelId: string | null = null;
  private contextTokens = 0;
  private running: AbortController | null = null;

  constructor(private readonly options: LocalChatSessionOptions) {}

  get selectedModelId(): string | null {
    return this.modelId;
  }

  get generating(): boolean {
    return this.running !== null;
  }

  capabilities(): LocalModelCapabilities | null {
    const model = this.modelId ? findModel(this.options.catalog, this.modelId) : undefined;
    return model ? capabilitiesOf(model, this.contextTokens) : null;
  }

  /** Loads the model, unloading the one before it. Refuses a model this phone cannot hold. */
  async selectModel(modelId: string): Promise<void> {
    const { engine, catalog, profile } = this.options;
    const model = findModel(catalog, modelId);
    if (!model || !isInstalled(engine.stateOf(modelId))) {
      throw new LocalChatError("not_installed");
    }
    if (!bestChoiceFor(model, profile, catalog)) throw new LocalChatError("insufficient_memory");

    this.stop();
    if (engine.loadedModelId && engine.loadedModelId !== modelId) await engine.unload();
    this.modelId = null;
    const outcome = await engine.load(modelId);
    if (outcome.kind === "not_installed") throw new LocalChatError("not_installed");
    if (outcome.kind === "failed") {
      switch (outcome.reason) {
        case "out_of_memory":
          throw new LocalChatError("insufficient_memory");
        case "invalid_file":
          throw new LocalChatError("invalid_file");
        case "file_missing":
          throw new LocalChatError("not_installed");
        default:
          throw new LocalChatError("load_failed");
      }
    }
    this.modelId = modelId;
    this.contextTokens = outcome.info.contextTokens;
  }

  async unload(): Promise<void> {
    this.stop();
    this.modelId = null;
    await this.options.engine.unload();
  }

  /** Stops the answer being written; what it wrote so far is kept. */
  stop(): void {
    this.running?.abort();
  }

  /** Answers `text`, passing each piece to `onText` as it is written, and saves both turns. */
  async send(text: string, onText: (text: string) => void): Promise<LocalReply> {
    const { engine, store, conversationId } = this.options;
    const now = this.options.now ?? Date.now;
    const modelId = this.modelId;
    if (!modelId) throw new LocalChatError("not_installed", "No local model is selected");
    if (this.running) throw new LocalChatError("generation_failed", "An answer is being written");
    // The phone may have unloaded the model while the app was in the background.
    if (engine.loadedModelId !== modelId) await this.selectModel(modelId);

    const controller = new AbortController();
    this.running = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

    try {
      const conversation =
        (await store.get(conversationId)) ?? newConversation(conversationId, now());
      conversation.messages.push({ role: "user", content: text, createdAt: now() });
      const replyTokens = this.options.replyTokens ?? DEFAULT_REPLY_TOKENS;
      const messages = fitToContext(toChatMessages(conversation), {
        contextTokens: this.contextTokens,
        replyTokens,
      });

      let written = "";
      let result: { text: string; stopped: boolean };
      try {
        result = await engine.generate(
          {
            messages,
            maxTokens: replyTokens,
            temperature: this.options.temperature ?? DEFAULT_TEMPERATURE,
            signal: controller.signal,
          },
          (piece) => {
            written += piece;
            onText(piece);
          },
        );
      } catch (error) {
        if (!controller.signal.aborted) {
          await this.save(conversation, modelId, now());
          throw new LocalChatError(
            "generation_failed",
            error instanceof Error ? error.message : String(error),
          );
        }
        result = { text: written, stopped: true };
      }

      const gated = gateModelOutput(result.text);
      const stopped = result.stopped || controller.signal.aborted;
      conversation.messages.push({
        role: "assistant",
        content: gated.text,
        createdAt: now(),
        ...(stopped ? { stopped: true } : {}),
      });
      await this.save(conversation, modelId, now());
      if (timedOut) throw new LocalChatError("timeout");
      return { text: gated.text, stopped, refusedToolCalls: gated.refused };
    } finally {
      clearTimeout(timer);
      this.running = null;
    }
  }

  private save(conversation: Conversation, modelId: string, now: number): Promise<void> {
    return this.options.store.save({ ...conversation, modelId, updatedAt: now });
  }
}

const toChatMessages = (conversation: Conversation): LocalChatMessage[] =>
  conversation.messages.map(({ role, content }) => ({ role, content }));

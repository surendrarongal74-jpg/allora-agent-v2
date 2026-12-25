import type { Catalog } from "../catalog/catalog-types";
import type { DeviceProfile } from "../device/device-types";
import type { LocalModelEngine } from "../engine/model-engine";
import { isInstalled } from "../engine/model-state";
import type { NetworkStatus } from "../policy/download-policy";
import type { RecordGeneration } from "../release/metrics";
import type { Conversation, ConversationStore } from "./conversation-store";
import { newConversation } from "./conversation-store";
import type { ExecutionMode } from "./execution-mode";
import { decideRoute, estimateComplexity } from "./execution-mode";
import type { LocalChatErrorCode } from "./local-chat-session";
import { LocalChatError, LocalChatSession } from "./local-chat-session";

/** A turn as the thread draws it. */
export type LocalThreadMessage = {
  id: string;
  role: "user" | "bot";
  text: string;
  /** The answer was stopped before the model finished. */
  stopped?: boolean;
};

export type LocalChatProblem = LocalChatErrorCode | "offline" | "cloud_not_authorized";

export type LocalChatView = {
  mode: ExecutionMode;
  modelId: string | null;
  conversationId: string | null;
  messages: LocalThreadMessage[];
  /** What the model has written so far of the answer in progress. */
  streaming: string | null;
  generating: boolean;
  error: LocalChatProblem | null;
  cloudConsent: boolean;
  /** The last message hybrid mode sent to the cloud, alone, with the user's consent. */
  sentToCloud: string | null;
  conversations: Conversation[];
};

type Choice<T extends string> = {
  get(): T | null;
  set(next: T | null): Promise<void>;
  subscribe(listener: () => void): () => void;
};

type ControllerEngine = Pick<
  LocalModelEngine,
  "stateOf" | "load" | "unload" | "generate" | "loadedModelId"
> &
  Partial<Pick<LocalModelEngine, "inForeground">>;

export type LocalChatControllerOptions = {
  engine: ControllerEngine;
  catalog: Catalog;
  profile: DeviceProfile;
  store: ConversationStore;
  mode: Choice<ExecutionMode>;
  model: Choice<string>;
  network: () => Promise<NetworkStatus>;
  now?: () => number;
  /** Receives how each local answer performed; it stays on the phone. */
  recordGeneration?: RecordGeneration;
};

/** Sends one message, without any history, to the cloud chat. */
export type SendToCloud = (text: string) => Promise<void>;

/**
 * The local chat for one account: which conversation is open, its turns and the answer being
 * written. Screens read it through `useLocalChat`; nothing here draws.
 */
export class LocalChatController {
  private view: LocalChatView;
  private session: LocalChatSession | null = null;
  /** A message held back until the user allows the cloud for this conversation. */
  private waiting: { text: string; cloud: SendToCloud } | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly options: LocalChatControllerOptions) {
    this.view = {
      mode: options.mode.get() ?? "cloud",
      modelId: options.model.get(),
      conversationId: null,
      messages: [],
      streaming: null,
      generating: false,
      error: null,
      cloudConsent: false,
      sentToCloud: null,
      conversations: [],
    };
    // The chat model screen changes these while a chat is open.
    options.mode.subscribe(() => this.update({ mode: options.mode.get() ?? "cloud" }));
    options.model.subscribe(() => this.update({ modelId: options.model.get() }));
  }

  get snapshot(): LocalChatView {
    return this.view;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Installed models, by catalogue id, in catalogue order. */
  installedModelIds(): string[] {
    const { catalog, engine } = this.options;
    return catalog.models
      .filter((model) => isInstalled(engine.stateOf(model.id)))
      .map((model) => model.id);
  }

  async setMode(mode: ExecutionMode): Promise<void> {
    this.update({ error: null });
    await this.options.mode.set(mode);
  }

  /** Picks the model new answers use; it loads on the next message. */
  async selectModel(modelId: string): Promise<void> {
    if (!this.installedModelIds().includes(modelId)) {
      this.update({ error: "not_installed" });
      return;
    }
    this.update({ error: null });
    await this.options.model.set(modelId);
  }

  /** Opens a conversation, new or saved, and lists the others. */
  async open(conversationId: string): Promise<void> {
    if (this.view.conversationId === conversationId && this.session) return;
    this.stop();
    this.waiting = null;
    const { engine, catalog, profile, store, now, recordGeneration } = this.options;
    this.session = new LocalChatSession({
      engine,
      catalog,
      profile,
      store,
      conversationId,
      now,
      recordGeneration,
    });
    this.update({
      conversationId,
      messages: [],
      streaming: null,
      error: null,
      sentToCloud: null,
      cloudConsent: false,
    });
    await this.reload();
  }

  stop(): void {
    this.session?.stop();
  }

  clearError(): void {
    this.update({ error: null });
  }

  /** Allows this conversation to go to the cloud, then sends the message that was held for it. */
  async grantCloudConsent(): Promise<void> {
    const id = this.view.conversationId;
    if (!id) return;
    const now = this.options.now ?? Date.now;
    const conversation = (await this.options.store.get(id)) ?? newConversation(id, now());
    await this.options.store.save({ ...conversation, cloudConsent: true, updatedAt: now() });
    this.update({ cloudConsent: true, error: null });
    const waiting = this.waiting;
    this.waiting = null;
    if (waiting) await this.send(waiting.text, waiting.cloud);
  }

  /** Answers `text` where the mode sends it. Errors end up in the view, not thrown. */
  async send(text: string, cloud: SendToCloud): Promise<void> {
    const session = this.session;
    const id = this.view.conversationId;
    const trimmed = text.trim();
    if (!session || !id || !trimmed || this.view.generating) return;
    this.update({ error: null, sentToCloud: null });

    const { modelId, mode } = this.view;
    const [network, conversation] = await Promise.all([
      this.options.network(),
      this.options.store.get(id),
    ]);
    const cloudConsent = conversation?.cloudConsent ?? false;
    const route = decideRoute({
      mode,
      online: network.online,
      localReady: modelId !== null && isInstalled(this.options.engine.stateOf(modelId)),
      // Whether it fits is checked when the model loads, which reports insufficient_memory.
      fits: true,
      complexity: estimateComplexity(trimmed),
      cloudConsent,
    });

    if ("blocked" in route) {
      if (route.blocked === "cloud_not_authorized") this.waiting = { text: trimmed, cloud };
      this.update({
        error: route.blocked === "local_unavailable" ? "not_installed" : route.blocked,
      });
      return;
    }
    if (route.target === "cloud") {
      // Only this message leaves the phone; the local history never does.
      try {
        await cloud(trimmed);
        this.update({ sentToCloud: trimmed });
      } catch {
        this.update({ error: "offline" });
      }
      return;
    }

    const shown = this.view.messages;
    this.update({
      generating: true,
      streaming: "",
      messages: [...shown, { id: `pending-${shown.length}`, role: "user", text: trimmed }],
    });
    try {
      if (modelId && session.selectedModelId !== modelId) await session.selectModel(modelId);
      await session.send(trimmed, (piece) => {
        this.update({ streaming: (this.view.streaming ?? "") + piece });
      });
      this.update({ generating: false, streaming: null });
    } catch (error) {
      const code: LocalChatErrorCode =
        error instanceof LocalChatError ? error.code : "generation_failed";
      this.update({ generating: false, streaming: null, error: code });
    }
    await this.reload();
  }

  private async reload(): Promise<void> {
    const id = this.view.conversationId;
    if (!id) return;
    const conversations = await this.options.store.list();
    if (this.view.conversationId !== id) return;
    const conversation = conversations.find((item) => item.id === id) ?? null;
    const patch: Partial<LocalChatView> = {
      conversations,
      cloudConsent: conversation?.cloudConsent ?? false,
    };
    // The saved turns replace the shown ones, unless an answer started meanwhile.
    if (!this.view.generating) patch.messages = conversation ? toThreadMessages(conversation) : [];
    this.update(patch);
  }

  private update(patch: Partial<LocalChatView>): void {
    this.view = { ...this.view, ...patch };
    for (const listener of this.listeners) listener();
  }
}

export function toThreadMessages(conversation: Conversation): LocalThreadMessage[] {
  return conversation.messages.map((message, index) => ({
    id: `${conversation.id}-${index}`,
    role: message.role === "user" ? "user" : "bot",
    text: message.content,
    ...(message.stopped ? { stopped: true } : {}),
  }));
}

/** A local conversation id for a chat with one bot; ids allow letters, digits, `_` and `-`. */
export const conversationIdForBot = (botId: string): string =>
  `bot-${botId.replace(/[^\w-]/g, "_")}`.slice(0, 128);

import { bestEffort } from "@rakazo/logging/best-effort";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { queryClient } from "../../query/query";
import { watchNativeMemoryPressure } from "../device/memory-pressure";
import { readNetworkStatus } from "../downloads/network-status";
import type { PhoneModels } from "../engine/phone-engine";
import { openMetricsLog } from "../release/metrics";
import { phoneModelsQuery } from "../screens/use-phone-models";
import { executionModeChoice, localChatModelChoice } from "./chat-preferences";
import { openConversationStore } from "./conversation-store";
import type { ExecutionMode } from "./execution-mode";
import { watchAppLifecycle } from "./lifecycle";
import type { LocalChatView, SendToCloud } from "./local-chat-controller";
import { conversationIdForBot, LocalChatController } from "./local-chat-controller";
import { phoneConversationFiles } from "./phone-conversation-files";

let current: { phone: PhoneModels; accountId: string; controller: LocalChatController } | null =
  null;
let stopWatching: (() => void) | null = null;

/**
 * The one local chat for the signed-in account. The phone's engine opens once for the app; switching
 * accounts drops the other account's chat, whose conversations live in their own folder.
 */
export function localChatFor(phone: PhoneModels, accountId: string): LocalChatController {
  if (current?.phone === phone && current.accountId === accountId) return current.controller;
  current?.controller.stop();
  stopWatching?.();
  const metrics = openMetricsLog(phoneConversationFiles, accountId);
  const controller = new LocalChatController({
    engine: phone.engine,
    catalog: phone.catalog,
    profile: phone.profile,
    store: openConversationStore(phoneConversationFiles, accountId),
    mode: executionModeChoice,
    model: localChatModelChoice,
    network: readNetworkStatus,
    recordGeneration: (metric) => {
      void bestEffort("record local answer metrics", metrics.record(metric));
    },
  });
  stopWatching = watchAppLifecycle(
    AppState,
    phone.engine,
    () => controller.stop(),
    watchNativeMemoryPressure,
  );
  current = { phone, accountId, controller };
  return controller;
}

/** The execution mode chosen on this device, read without opening the engine. */
export function useExecutionMode(): ExecutionMode {
  useEffect(() => {
    void executionModeChoice.load();
  }, []);
  return useSyncExternalStore(executionModeChoice.subscribe, executionModeChoice.get) ?? "cloud";
}

/** The on-device model chosen for chats on this device. */
export function useLocalChatModel(): string | null {
  useEffect(() => {
    void localChatModelChoice.load();
  }, []);
  return useSyncExternalStore(localChatModelChoice.subscribe, localChatModelChoice.get);
}

const idle = (): (() => void) => () => undefined;

export type UseLocalChat = LocalChatView & {
  installedModelIds: string[];
  setMode: (mode: ExecutionMode) => void;
  selectModel: (modelId: string) => void;
  send: (text: string, cloud: SendToCloud) => void;
  stop: () => void;
  grantCloudConsent: () => void;
  clearError: () => void;
  /** Opens another saved conversation of this account. */
  continueConversation: (conversationId: string) => void;
};

/**
 * The local conversation for a chat with `botId`, for the signed-in account. Null while the engine
 * opens, and on platforms without local AI.
 */
export function useLocalChat(
  accountId: string,
  botId: string | undefined,
  enabled = true,
): UseLocalChat | null {
  const { data } = useQuery({ ...phoneModelsQuery, enabled }, queryClient);
  const phone = data ?? null;
  const controller = phone ? localChatFor(phone, accountId) : null;
  useEffect(() => {
    void Promise.all([executionModeChoice.load(), localChatModelChoice.load()]);
  }, []);
  useEffect(() => {
    if (controller && botId) void controller.open(conversationIdForBot(botId));
  }, [controller, botId]);
  const subscribe = useCallback(
    (listener: () => void) => (controller ? controller.subscribe(listener) : idle()),
    [controller],
  );
  const view = useSyncExternalStore(subscribe, () => controller?.snapshot ?? null);
  // Redraws when a model finishes installing or is removed.
  useSyncExternalStore(
    useCallback((listener) => phone?.engine.subscribe(listener) ?? idle(), [phone]),
    () => phone?.engine.revision ?? -1,
  );
  if (!controller || !view) return null;
  return {
    ...view,
    installedModelIds: controller.installedModelIds(),
    setMode: (mode) => void bestEffort("save the chat mode", controller.setMode(mode)),
    selectModel: (modelId) =>
      void bestEffort("save the local chat model", controller.selectModel(modelId)),
    send: (text, cloud) => void bestEffort("answer a local chat", controller.send(text, cloud)),
    stop: () => controller.stop(),
    grantCloudConsent: () =>
      void bestEffort("allow the cloud for a local chat", controller.grantCloudConsent()),
    clearError: () => controller.clearError(),
    continueConversation: (conversationId) =>
      void bestEffort("open a local chat", controller.open(conversationId)),
  };
}

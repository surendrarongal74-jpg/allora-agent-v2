import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useMemo } from "react";
import type { MobileMessage } from "../../api/mobile-types";
import { queryClient } from "../../query/query";
import { localAiEnabled } from "../release/feature-flag";
import { phoneModelsQuery } from "../screens/use-phone-models";
import type { LocalChatProblem, LocalThreadMessage, SendToCloud } from "./local-chat-controller";
import { useExecutionMode, useLocalChat } from "./use-local-chat";

export type LocalThread = {
  /** The local turns, and the answer being written, in the shape the thread list draws. */
  messages: MobileMessage[];
  generating: boolean;
  /** Waiting for the first words of the answer. */
  thinking: boolean;
  send: (text: string) => void;
  stop: () => void;
  error: { text: string; action: { label: string; onPress: () => void } | null } | null;
};

/**
 * The chat with `botId` answered on this phone, when the chosen mode is Local or Hybrid and the
 * phone can run models; null otherwise, and the chat stays in the cloud as before. While the engine
 * opens, nothing is sent anywhere.
 */
export function useLocalThread({
  userId,
  botId,
  enabled,
  sendToCloud,
}: {
  userId: string;
  botId: string | undefined;
  enabled: boolean;
  sendToCloud: SendToCloud;
}): LocalThread | null {
  const { t } = useLingui();
  const router = useRouter();
  const mode = useExecutionMode();
  const on = enabled && localAiEnabled() && mode !== "cloud" && Boolean(botId);
  const engine = useQuery({ ...phoneModelsQuery, enabled: on }, queryClient);
  const chat = useLocalChat(userId, on ? botId : undefined, on);
  const opening = on && engine.data === undefined && !engine.error;
  const shown = chat?.messages;
  const streaming = chat?.streaming ?? null;
  const messages = useMemo(
    () => toMobileMessages(shown ?? [], streaming, botId),
    [shown, streaming, botId],
  );
  if (!on || (!opening && !chat)) return null;
  if (!chat)
    return {
      messages: [],
      generating: false,
      thinking: false,
      send: () => undefined,
      stop: () => undefined,
      error: null,
    };

  const problemText: Record<LocalChatProblem, string> = {
    not_installed: t`Choose a downloaded model to chat on this phone.`,
    insufficient_memory: t`This model needs more memory than this phone has free.`,
    invalid_file: t`The model file is damaged. Download it again.`,
    load_failed: t`The model could not start.`,
    generation_failed: t`The answer could not be finished.`,
    timeout: t`The answer took too long and was stopped.`,
    offline: t`You are offline.`,
    cloud_not_authorized: t`This message needs the cloud.`,
  };
  const chooseModel = {
    label: t`Choose a model`,
    onPress: () => router.push({ pathname: "/chat-model", params: { botId } }),
  };
  const actionFor = (problem: LocalChatProblem) => {
    switch (problem) {
      case "cloud_not_authorized":
        return { label: t`Use cloud for this chat`, onPress: chat.grantCloudConsent };
      case "not_installed":
      case "insufficient_memory":
      case "invalid_file":
        return chooseModel;
      default:
        return null;
    }
  };

  return {
    messages,
    generating: chat.generating,
    thinking: chat.generating && !chat.streaming,
    send: (text) => chat.send(text, sendToCloud),
    stop: chat.stop,
    error: chat.error ? { text: problemText[chat.error], action: actionFor(chat.error) } : null,
  };
}

export function toMobileMessages(
  messages: readonly LocalThreadMessage[],
  streaming: string | null,
  botId: string | undefined,
): MobileMessage[] {
  const rows: readonly LocalThreadMessage[] = streaming
    ? [...messages, { id: "streaming", role: "bot", text: streaming }]
    : messages;
  return rows
    .filter((message) => message.text)
    .map(
      (message): MobileMessage => ({
        id: `local-${message.id}`,
        role: message.role,
        ...(message.role === "bot" && botId ? { botId } : {}),
        blocks: [{ kind: "text" as const, text: message.text }],
      }),
    );
}

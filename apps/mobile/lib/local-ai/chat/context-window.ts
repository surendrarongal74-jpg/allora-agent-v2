import type { LocalChatMessage } from "../runtime/local-model-runtime";

/** Fixed cost of the role markers a chat template wraps each message in. */
const PER_MESSAGE_TOKENS = 4;

/**
 * A deliberately high estimate: real tokenizers average closer to four characters a token in English,
 * so three leaves room for code, numbers and other languages without asking the model.
 */
export const estimateTokens = (message: LocalChatMessage): number =>
  Math.ceil(message.content.length / 3) + PER_MESSAGE_TOKENS;

export type ContextBudget = { contextTokens: number; replyTokens: number };

/**
 * Drops the oldest messages that are not system messages until the rest fits beside the reply. The
 * newest message is always kept, so the model answers what was just asked.
 */
export function fitToContext(
  messages: readonly LocalChatMessage[],
  { contextTokens, replyTokens }: ContextBudget,
): LocalChatMessage[] {
  let left = contextTokens - replyTokens;
  for (const message of messages) if (message.role === "system") left -= estimateTokens(message);

  const keep = new Set<number>();
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role === "system") continue;
    const cost = estimateTokens(message);
    if (cost > left && keep.size > 0) break;
    keep.add(index);
    left -= cost;
  }
  return messages.filter((message, index) => message.role === "system" || keep.has(index));
}

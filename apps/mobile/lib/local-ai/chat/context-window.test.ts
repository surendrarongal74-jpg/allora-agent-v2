import { describe, expect, it } from "vitest";
import type { LocalChatMessage } from "../runtime/local-model-runtime";
import { estimateTokens, fitToContext } from "./context-window";

/** A message estimated at exactly 10 tokens. */
const msg = (role: LocalChatMessage["role"], tag: string): LocalChatMessage => ({
  role,
  content: tag.padEnd(18, "."),
});

describe("fitToContext", () => {
  it("estimates three characters a token plus the message markers", () => {
    expect(estimateTokens(msg("user", "a"))).toBe(10);
  });

  it("keeps everything that fits", () => {
    const messages = [msg("system", "s"), msg("user", "1"), msg("assistant", "2")];
    expect(fitToContext(messages, { contextTokens: 100, replyTokens: 50 })).toEqual(messages);
  });

  it("drops the oldest turns first and keeps the system message", () => {
    const messages = [
      msg("system", "s"),
      msg("user", "1"),
      msg("assistant", "2"),
      msg("user", "3"),
      msg("assistant", "4"),
      msg("user", "5"),
    ];
    const kept = fitToContext(messages, { contextTokens: 60, replyTokens: 20 });
    expect(kept.map((m) => m.content[0])).toEqual(["s", "3", "4", "5"]);
  });

  it("keeps the newest message even when it alone is over budget", () => {
    const messages = [msg("user", "1"), { role: "user" as const, content: "x".repeat(600) }];
    expect(fitToContext(messages, { contextTokens: 50, replyTokens: 20 })).toEqual([messages[1]]);
  });
});

import { describe, expect, it, vi } from "vitest";
import { toMobileMessages } from "./use-local-thread";

vi.mock("expo-router", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../../query/query", () => ({ queryClient: {} }));
vi.mock("../screens/use-phone-models", () => ({ phoneModelsQuery: {} }));
vi.mock("./use-local-chat", () => ({ useExecutionMode: vi.fn(), useLocalChat: vi.fn() }));

describe("toMobileMessages", () => {
  it("draws each local turn as a text message, with the bot on its answers", () => {
    const rows = toMobileMessages(
      [
        { id: "1", role: "user", text: "Hi" },
        { id: "2", role: "bot", text: "Hello" },
      ],
      null,
      "bot-1",
    );

    expect(rows).toEqual([
      { id: "local-1", role: "user", blocks: [{ kind: "text", text: "Hi" }] },
      { id: "local-2", role: "bot", botId: "bot-1", blocks: [{ kind: "text", text: "Hello" }] },
    ]);
  });

  it("adds the answer being written as the last message", () => {
    const rows = toMobileMessages([{ id: "1", role: "user", text: "Hi" }], "Hel", "bot-1");

    expect(rows.at(-1)).toEqual({
      id: "local-streaming",
      role: "bot",
      botId: "bot-1",
      blocks: [{ kind: "text", text: "Hel" }],
    });
  });

  it("leaves out empty turns, such as an answer that has not started", () => {
    const rows = toMobileMessages(
      [
        { id: "1", role: "user", text: "Hi" },
        { id: "2", role: "bot", text: "" },
      ],
      "",
      undefined,
    );

    expect(rows).toEqual([{ id: "local-1", role: "user", blocks: [{ kind: "text", text: "Hi" }] }]);
  });
});

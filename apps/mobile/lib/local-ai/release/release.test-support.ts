import { vi } from "vitest";
import { bundledCatalog } from "../catalog/bundled-catalog";
import { fakeModelFiles, memoryConversationFiles } from "../chat/chat.test-support";
import { openConversationStore } from "../chat/conversation-store";
import { LocalChatSession } from "../chat/local-chat-session";
import { memoryStore } from "../engine/engine.test-support";
import { LocalModelEngine } from "../engine/model-engine";
import { phone } from "../policy/policy.test-support";
import type {
  LocalGenerateRequest,
  LocalLoadOptions,
  LocalModelHandle,
  LocalModelRuntime,
} from "../runtime/local-model-runtime";
import { catalogModelFiles } from "../runtime/model-file.test-support";
import type { GenerationMetric } from "./metrics";

/** Fits the 8 GB Android phone. */
export const SMALL_MODEL = "lfm3-1.7b";

/** A clock tests move by hand. */
export function manualClock(start = 0) {
  let time = start;
  return {
    now: () => time,
    advance(ms: number) {
      time += ms;
    },
  };
}

/**
 * A runtime that moves `clock` the way a phone would: loading takes `loadMs`, reading the prompt
 * `promptMs`, and each piece `pieceMs`. It reports one token per piece.
 */
export function timedRuntime(
  clock: ReturnType<typeof manualClock>,
  { loadMs = 300, promptMs = 50, pieceMs = 100, pieces = ["Hel", "lo", "!"] } = {},
) {
  return {
    load: vi.fn(async (path: string, _options: LocalLoadOptions) => {
      clock.advance(loadMs);
      return { id: path };
    }),
    unload: vi.fn(async (_handle: LocalModelHandle) => {}),
    generate: vi.fn(
      async (
        _handle: LocalModelHandle,
        request: LocalGenerateRequest,
        onText: (text: string) => void,
      ) => {
        clock.advance(promptMs);
        let text = "";
        for (const piece of pieces) {
          if (request.signal.aborted) return { text, stopped: true };
          clock.advance(pieceMs);
          text += piece;
          onText(piece);
        }
        return {
          text,
          stopped: false,
          usage: { promptTokens: 12, completionTokens: pieces.length },
        };
      },
    ),
  } satisfies LocalModelRuntime;
}

/** An engine and session on the 8 GB Android test phone that never reach the network. */
export async function releaseSetup(runtime: LocalModelRuntime, now: () => number) {
  const profile = phone.android8();
  const engine = new LocalModelEngine({
    catalog: bundledCatalog,
    profile,
    store: memoryStore(),
    files: fakeModelFiles([SMALL_MODEL]),
    runtime: async () => runtime,
    openFile: catalogModelFiles(bundledCatalog),
    network: async () => {
      throw new Error("Release tests must not touch the network");
    },
    runtimeVersion: "1.0/16",
  });
  await engine.start();
  const recorded: GenerationMetric[] = [];
  const session = new LocalChatSession({
    engine,
    catalog: bundledCatalog,
    profile,
    store: openConversationStore(memoryConversationFiles(), "account-1"),
    conversationId: "c1",
    now,
    recordGeneration: (metric) => recorded.push(metric),
  });
  return { engine, session, recorded, profile };
}

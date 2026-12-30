// @vitest-environment jsdom
import type { MessageBlock, ThreadMessage } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act, useCallback, useMemo, useRef } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rpc } from "../../../lib/query/rpc";
import { Transcript } from "./transcript";

const messageRenders = vi.hoisted(() => new Map<string, number>());

vi.mock("./message-view", async () => {
  const { createElement, memo } = await import("react");
  return {
    MessageView: memo(function MessageView({
      message,
      separateAnswers,
    }: {
      message: { id: string };
      separateAnswers?: ReadonlySet<MessageBlock>;
    }) {
      messageRenders.set(message.id, (messageRenders.get(message.id) ?? 0) + 1);
      return createElement("div", {
        "data-testid": `message-${message.id}`,
        "data-separate-answer": separateAnswers ? "linked" : undefined,
      });
    }),
  };
});

vi.mock("../../../components/computers/ComputerLiveCard", async () => {
  const { createElement } = await import("react");
  return {
    ComputerLiveCard: ({
      botId,
      step,
      onOpen,
    }: {
      botId: string;
      step?: string;
      onOpen?: () => void;
    }) =>
      createElement(
        "button",
        { type: "button", "data-testid": "computer-live-card", "data-bot": botId, onClick: onOpen },
        step,
      ),
  };
});
vi.mock("../../../components/computers/BrowserLiveCard", async () => {
  const { createElement } = await import("react");
  return {
    BrowserLiveCard: ({ botId }: { botId: string }) =>
      createElement("div", { "data-testid": "browser-live-card", "data-bot": botId }),
  };
});

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
  }),
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  messageRenders.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  HTMLElement.prototype.scrollTo = () => undefined;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function message(id: string, text: string): ThreadMessage {
  return {
    id,
    threadId: "thread",
    seq: 1,
    role: "bot",
    createdAt: "2026-10-30T12:00:00.000Z",
    blocks: [{ kind: "text", text }],
  };
}

function Host({
  messages,
  running = false,
  workingBots = [],
  onOpenComputer,
}: {
  messages: ThreadMessage[];
  running?: boolean;
  workingBots?: { botId: string; color: string }[];
  onOpenComputer?: (botId?: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const artifactTarget = useMemo(() => ({ botId: "bot" }), []);
  const none = useMemo(() => new Set<string>(), []);
  const reply = useCallback(() => undefined, []);
  const resolved = useCallback(async () => undefined, []);
  const quote = useCallback(() => undefined, []);
  const peer = useCallback(() => undefined, []);
  const refresh = useCallback(async () => undefined, []);
  const answer = useCallback(async () => undefined, []);
  const react = useCallback(async () => undefined, []);
  return (
    <Transcript
      rpc={rpc}
      scrollRef={scrollRef}
      scrollRequest={null}
      onScrollRequestHandled={reply}
      followRequest={0}
      artifactTarget={artifactTarget}
      transcript={{
        messages,
        folded: new Map(),
        markerOf: new Map(),
        mergedInto: new Map(),
      }}
      showToolActivity={false}
      olderCursor={null}
      unreadAfterSeq={null}
      loadingOlder={false}
      answerableAskIds={none}
      dismissableAskIds={none}
      running={running}
      workingBots={workingBots}
      onLoadOlder={reply}
      onOpenBot={reply}
      onAnswer={answer}
      onReply={reply}
      onMarkUnread={reply}
      onQuote={quote}
      onReact={react}
      onJumpToMessage={reply}
      onOpenPeerMessages={peer}
      peerBot={peer}
      onRefresh={refresh}
      onBotChanged={refresh}
      onAddRoutine={quote}
      voiceReady={false}
      speakingMessageId={null}
      callHoldsSpeaker={false}
      onSpeak={reply}
      onOpenComputer={onOpenComputer ?? reply}
      onReleaseComputer={resolved}
    />
  );
}

it.each([false, true])(
  "leaves an unchanged message unrendered when a later one updates (mentions: %s)",
  (withMentions) => {
    const kept = message("kept", "Earlier");
    const announcement: ThreadMessage = {
      ...message("announcement", ""),
      blocks: [{ kind: "child_bot", botId: "child", name: "Planner", status: "created" }],
    };
    const earlier = withMentions ? [announcement, kept] : [kept];
    const live = message("progress:run", "Draft");
    act(() => root.render(<Host messages={[...earlier, live]} />));
    expect(messageRenders.get("kept")).toBe(1);
    expect(messageRenders.get("progress:run")).toBe(1);

    act(() =>
      root.render(<Host messages={[...earlier, message("progress:run", "Draft continues")]} />),
    );
    expect(messageRenders.get("kept")).toBe(1);
    expect(messageRenders.get("progress:run")).toBe(2);
    if (withMentions) {
      expect(messageRenders.has("announcement")).toBe(false);
      const renamed: ThreadMessage = {
        ...announcement,
        blocks: [{ kind: "child_bot", botId: "child", name: "Writer", status: "created" }],
      };
      act(() => root.render(<Host messages={[renamed, kept, live]} />));
      expect(messageRenders.get("kept")).toBe(2);
    }
  },
);

it("redraws a page card's reply only when a newer card supersedes it", () => {
  const card = (id: string, version: number): ThreadMessage => ({
    ...message(id, ""),
    botId: "bot",
    blocks: [{ kind: "page", pageId: "page", version, title: "Plan" }],
  });
  const reply = { ...message("reply", "Here is the plan"), botId: "bot" };
  const earlier = [card("card", 1), reply];
  act(() => root.render(<Host messages={[...earlier, message("progress:run", "Draft")]} />));
  act(() =>
    root.render(<Host messages={[...earlier, message("progress:run", "Draft continues")]} />),
  );
  expect(messageRenders.has("card")).toBe(false);
  expect(messageRenders.get("reply")).toBe(1);

  act(() => root.render(<Host messages={[...earlier, card("card-2", 2)]} />));
  expect(messageRenders.get("reply")).toBe(2);
});

it.each(["Build a plan", "👍"])(
  "only marks a question's answer as repeated while its user message is visible (%s)",
  (answer) => {
    const question: ThreadMessage = {
      ...message("question", ""),
      blocks: [
        {
          kind: "ask",
          text: "What next?",
          status: "answered",
          answer,
          answerMessageId: "reply",
        },
      ],
    };
    const reply: ThreadMessage = {
      ...message("reply", answer),
      replyToMessageId: question.id,
      role: "user",
      seq: 2,
    };
    act(() => root.render(<Host messages={[question]} />));
    expect(
      container
        .querySelector('[data-testid="message-question"]')
        ?.getAttribute("data-separate-answer"),
    ).toBeNull();
    act(() => root.render(<Host messages={[question, reply]} />));
    expect(
      container
        .querySelector('[data-testid="message-question"]')
        ?.getAttribute("data-separate-answer"),
    ).toBe("linked");
    act(() => root.render(<Host messages={[question]} />));
    expect(
      container
        .querySelector('[data-testid="message-question"]')
        ?.getAttribute("data-separate-answer"),
    ).toBeNull();
  },
);

// jsdom has no layout, so this checks the card frame reserves the same room for
// the hover actions as a text bubble rather than measuring where they land.
it("reserves the hover actions' room beside a full-width question card", () => {
  const bubble = message("bubble", "Hello");
  const card: ThreadMessage = {
    ...message("card", ""),
    blocks: [{ kind: "ask", text: "What next?", status: "pending" }],
  };
  act(() => root.render(<Host messages={[bubble, card]} />));
  const [bubbleFrame, cardFrame] = container.querySelectorAll(
    '[data-testid="message-bubble-frame"]',
  );
  expect(bubbleFrame?.className).toContain("calc(100%_-_8rem)");
  expect(cardFrame?.className).toContain("calc(100%_-_8rem)");
});

function progress(pendingToolNames: string[], text = "Running npm run build"): ThreadMessage {
  return {
    ...message("progress:run", ""),
    blocks: [{ kind: "progress", text, activity: true, pendingToolNames }],
  };
}

it("shows the computer live while a computer tool runs, until the run ends, and opens it", () => {
  const open = vi.fn();
  const bots = [{ botId: "bot-1", color: "blue" }];
  const card = () =>
    container.querySelector<HTMLButtonElement>('[data-testid="computer-live-card"]');
  act(() => root.render(<Host messages={[progress(["web_search"])]} running workingBots={bots} />));
  expect(card()).toBeNull();
  act(() =>
    root.render(
      <Host messages={[progress(["shell"])]} running workingBots={bots} onOpenComputer={open} />,
    ),
  );
  expect(card()?.dataset.bot).toBe("bot-1");
  expect(card()?.textContent).toBe("Running npm run build");
  act(() => card()!.click());
  expect(open).toHaveBeenCalledWith("bot-1");
  // It stays while the run goes on with other tools, then goes when the run ends.
  act(() =>
    root.render(
      <Host
        messages={[progress(["web_search"])]}
        running
        workingBots={bots}
        onOpenComputer={open}
      />,
    ),
  );
  expect(card()).not.toBeNull();
  act(() => root.render(<Host messages={[progress([])]} running={false} workingBots={bots} />));
  expect(card()).toBeNull();
});

it("shows the page card instead of the computer card while the bot browses", () => {
  const bots = [{ botId: "bot-1", color: "blue" }];
  act(() =>
    root.render(
      <Host messages={[progress(["browser_act", "shell"])]} running workingBots={bots} />,
    ),
  );
  expect(container.querySelector('[data-testid="browser-live-card"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="computer-live-card"]')).toBeNull();
});

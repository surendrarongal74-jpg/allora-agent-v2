// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { preview, push, foreground } = vi.hoisted(() => ({
  preview: vi.fn(),
  push: vi.fn(),
  foreground: { value: true },
}));

vi.mock("react-native", async () => {
  const { createElement } = await import("react");
  return {
    View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
      createElement("div", { "data-testid": testID }, children),
    Text: ({ children }: { children?: ReactNode }) => createElement("span", null, children),
    Image: ({ source }: { source: { uri: string } }) => createElement("img", { src: source.uri }),
  };
});
vi.mock("expo-router", () => ({ useRouter: () => ({ push }) }));
vi.mock("../../lib/query/query", () => ({
  rpcQuery: (path: string, input: { botId: string }) => ({
    queryKey: [path, input],
    queryFn: () => preview(path, input),
  }),
}));
vi.mock("../../lib/platform/app-foreground", () => ({ useAppForeground: () => foreground.value }));
vi.mock("../../lib/appearance/appearance", () => ({
  mobileTokens: () => ({ foreground: "#000", mutedForeground: "#666", background: "#fff" }),
  resolveMobileAppearance: () => "light",
}));
vi.mock("../../lib/appearance/glass", () => ({
  BUBBLE_RADIUS: 18,
  glassBrand: { fill: "#00f", foreground: "#fff" },
  glassSurfaceStyle: () => ({}),
}));
vi.mock("../native/glass-surface", () => ({
  GlassSurface: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../ui/enter-animation", () => ({
  PopIn: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../ui/liquid-pressable", () => ({
  LiquidPressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => (
    <button type="button" aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("./browser-live-card", () => ({ LiveDot: () => null }));

import { COMPUTER_VIEW_REFRESH_MS, ComputerLiveCard } from "./computer-live-card";

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  foreground.value = true;
  client = new QueryClient();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  client.clear();
  preview.mockReset();
  push.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const render = (node: ReactNode) =>
  act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
const flush = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));
const card = () => container.querySelector('[data-testid="computer-live-card"]');
const image = () => container.querySelector("img")?.getAttribute("src") ?? null;

it("shows the computer's screen with the step and opens the full computer on tap", async () => {
  preview.mockResolvedValue({ image: "data:image/png;base64,AQID" });
  await render(<ComputerLiveCard botId="bot-1" name="Ada" step="Running the build" />);
  await flush();
  expect(preview).toHaveBeenCalledWith("computer/preview", { botId: "bot-1" });
  expect(image()).toBe("data:image/png;base64,AQID");
  expect(card()?.textContent).toContain("Running the build");
  act(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Open computer"]')!.click(),
  );
  expect(push).toHaveBeenCalledWith({
    pathname: "/computer",
    params: { botId: "bot-1", name: "Ada" },
  });
});

it("polls every 1.5 s and keeps the last frame when a read comes back empty", async () => {
  expect(COMPUTER_VIEW_REFRESH_MS).toBe(1500);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  preview
    .mockResolvedValueOnce({ image: "data:image/png;base64,first" })
    .mockResolvedValue({ image: null });
  await render(<ComputerLiveCard botId="bot-1" />);
  await act(async () => vi.advanceTimersByTimeAsync(10));
  expect(image()).toBe("data:image/png;base64,first");
  await act(async () => vi.advanceTimersByTimeAsync(COMPUTER_VIEW_REFRESH_MS + 50));
  expect(preview.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(image()).toBe("data:image/png;base64,first");
});

it("does not read the screen while the app is in the background", async () => {
  foreground.value = false;
  preview.mockResolvedValue({ image: "data:image/png;base64,AQID" });
  await render(<ComputerLiveCard botId="bot-1" />);
  await flush();
  expect(preview).not.toHaveBeenCalled();
});

it("shows nothing when the screen cannot be read and no frame was seen", async () => {
  preview.mockRejectedValue(new Error("not running"));
  await render(<ComputerLiveCard botId="bot-1" />);
  await flush();
  await flush();
  expect(card()).toBeNull();
});

// @vitest-environment jsdom

import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot as createRoot } from "../../lib/query/query-root.test-support";

const preview = vi.hoisted(() => vi.fn());

vi.mock("../../lib/query/query", () => ({
  useSpaceQueries: () => ({
    computer: {
      preview: {
        queryOptions: ({ input }: { input: { botId: string } }) => ({
          queryKey: ["computer", "preview", input],
          queryFn: () => preview(input),
        }),
      },
    },
  }),
}));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/ui-web", () => ({
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
    <button type="button" {...props} />
  ),
}));

import { COMPUTER_VIEW_REFRESH_MS, ComputerLiveCard } from "./ComputerLiveCard";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  preview.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const card = () => container.querySelector('[data-testid="computer-live-card"]');
const image = () => container.querySelector("img")?.getAttribute("src") ?? null;
const flush = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));

it("shows the computer's screen live with the step, and opens the full screen", async () => {
  preview.mockResolvedValue({ image: "data:image/png;base64,AQID" });
  const onOpen = vi.fn();
  await act(async () =>
    root.render(<ComputerLiveCard botId="bot-1" step="Running npm run build" onOpen={onOpen} />),
  );
  await flush();
  expect(preview).toHaveBeenCalledWith({ botId: "bot-1" });
  expect(card()).not.toBeNull();
  expect(image()).toBe("data:image/png;base64,AQID");
  expect(card()?.textContent).toContain("Running npm run build");
  const open = [...container.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Open computer"),
  )!;
  act(() => open.click());
  act(() => container.querySelector<HTMLButtonElement>("button")!.click());
  expect(onOpen).toHaveBeenCalledTimes(2);
});

it("polls the screen about every 1.5 s and keeps the last frame when a read is empty", async () => {
  expect(COMPUTER_VIEW_REFRESH_MS).toBe(1500);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  preview
    .mockResolvedValueOnce({ image: "data:image/png;base64,first" })
    .mockResolvedValue({ image: null });
  await act(async () => root.render(<ComputerLiveCard botId="bot-1" />));
  await act(async () => vi.advanceTimersByTimeAsync(10));
  expect(image()).toBe("data:image/png;base64,first");
  await act(async () => vi.advanceTimersByTimeAsync(COMPUTER_VIEW_REFRESH_MS + 50));
  expect(preview.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(image()).toBe("data:image/png;base64,first");
});

it("shows nothing when the screen cannot be read and no frame was seen", async () => {
  preview.mockRejectedValue(new Error("not running"));
  await act(async () => root.render(<ComputerLiveCard botId="bot-1" />));
  await flush();
  await flush();
  expect(card()).toBeNull();
});

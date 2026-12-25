import type { AppStateEvent, AppStateStatus } from "react-native";
import { describe, expect, it, vi } from "vitest";
import type { AppStateSource } from "./lifecycle";
import { watchAppLifecycle } from "./lifecycle";

function fakeAppState() {
  const listeners = new Map<AppStateEvent, Set<(state: AppStateStatus) => void>>();
  const source: AppStateSource = {
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
      return { remove: () => set.delete(listener) };
    },
  };
  const emit = (type: AppStateEvent, state: AppStateStatus = "active") => {
    for (const listener of listeners.get(type) ?? []) listener(state);
  };
  return { source, emit };
}

function setup() {
  const app = fakeAppState();
  const engine = {
    setForeground: vi.fn(async () => {}),
    unload: vi.fn(async () => {}),
    relieveMemoryPressure: vi.fn(async () => []),
  };
  const stop = vi.fn();
  const unwatch = watchAppLifecycle(app.source, engine, stop);
  return { app, engine, stop, unwatch };
}

describe("watchAppLifecycle", () => {
  it("stops the answer and unloads the model when the app goes to the background", () => {
    const { app, engine, stop } = setup();
    app.emit("change", "background");
    expect(engine.setForeground).toHaveBeenCalledWith(false);
    expect(stop).toHaveBeenCalled();
    expect(engine.unload).toHaveBeenCalled();
  });

  it("marks the app in front again when it becomes active", () => {
    const { app, engine } = setup();
    app.emit("change", "active");
    expect(engine.setForeground).toHaveBeenCalledWith(true);
    expect(engine.unload).not.toHaveBeenCalled();
  });

  it("stops the answer and hands a memory warning to the engine's low-memory policy", () => {
    const { app, engine, stop } = setup();
    app.emit("memoryWarning");
    expect(stop).toHaveBeenCalled();
    expect(engine.relieveMemoryPressure).toHaveBeenCalledWith("critical");
  });

  it("stops listening once unwatched", () => {
    const { app, engine, unwatch } = setup();
    unwatch();
    app.emit("change", "background");
    app.emit("memoryWarning");
    expect(engine.unload).not.toHaveBeenCalled();
    expect(engine.relieveMemoryPressure).not.toHaveBeenCalled();
  });
});

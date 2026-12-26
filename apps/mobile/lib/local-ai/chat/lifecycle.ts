import { bestEffort } from "@rakazo/logging/best-effort";
import type { AppStateEvent, AppStateStatus, NativeEventSubscription } from "react-native";
import type { LocalModelEngine } from "../engine/model-engine";

/** The parts of React Native's `AppState` this uses; tests give their own. */
export type AppStateSource = {
  addEventListener(
    type: AppStateEvent,
    // A memory warning passes no state.
    listener: (...state: [] | [AppStateStatus]) => void,
  ): NativeEventSubscription;
};

type LifecycleEngine = Pick<LocalModelEngine, "setForeground" | "unload" | "relieveMemoryPressure">;

/**
 * Frees the model's memory when the phone needs it: leaving the app or a memory warning stops the
 * answer being written and unloads the model, so the OS does not kill the app for it. The session
 * loads the model again on the next message. A memory warning goes through the engine's low-memory
 * policy, which also moves the phone to a smaller model when memory runs out twice in a short time.
 */
export function watchAppLifecycle(
  appState: AppStateSource,
  engine: LifecycleEngine,
  stopAnswer: () => void,
  /** Memory warnings AppState does not send (Android's critical trims). */
  watchMemoryPressure?: (onPressure: () => void) => () => void,
): () => void {
  const release = () => {
    stopAnswer();
    void bestEffort("unload the local model", engine.unload());
  };
  const change = appState.addEventListener("change", (state?: AppStateStatus) => {
    if (state === "active") {
      void bestEffort("mark the app in front", engine.setForeground(true));
    } else if (state === "background") {
      void bestEffort("mark the app in the background", engine.setForeground(false));
      release();
    }
  });
  const relieve = () => {
    stopAnswer();
    void bestEffort("free memory for the phone", engine.relieveMemoryPressure("critical"));
  };
  const memoryWarning = appState.addEventListener("memoryWarning", relieve);
  const stopPressure = watchMemoryPressure?.(relieve);
  return () => {
    change.remove();
    memoryWarning.remove();
    stopPressure?.();
  };
}

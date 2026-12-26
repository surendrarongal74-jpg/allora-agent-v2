import type { EventSubscription } from "expo-modules-core";
import { requireOptionalNativeModule } from "expo-modules-core";

type NativeMemoryPressure = {
  addListener(
    event: "onMemoryPressure",
    listener: (event: { level: number }) => void,
  ): EventSubscription;
};

/**
 * Calls `onPressure` on Android's critical memory trims, which the hardware module forwards because
 * React Native's AppState sends `memoryWarning` only on iOS. Returns a function that stops listening.
 */
export function watchNativeMemoryPressure(
  onPressure: () => void,
  native = requireOptionalNativeModule<NativeMemoryPressure>("RakazoHardwareInfo"),
): () => void {
  const trim = native?.addListener("onMemoryPressure", onPressure);
  return () => trim?.remove();
}

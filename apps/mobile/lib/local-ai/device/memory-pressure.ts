import type { EventSubscription } from "expo-modules-core";
import { requireOptionalNativeModule } from "expo-modules-core";
import { AppState } from "react-native";

type NativeMemoryPressure = {
  addListener(event: "onMemoryPressure", listener: (event: { level: number }) => void): EventSubscription;
};

/**
 * Calls `onPressure` when the phone runs critically short of memory: AppState's `memoryWarning` on
 * iOS, and the hardware module's trim callback on Android, where AppState does not send one. Returns
 * a function that stops listening.
 */
export function watchMemoryPressure(
  onPressure: () => void,
  native = requireOptionalNativeModule<NativeMemoryPressure>("RakazoHardwareInfo"),
): () => void {
  const warning = AppState.addEventListener("memoryWarning", onPressure);
  const trim = native?.addListener("onMemoryPressure", onPressure);
  return () => {
    warning.remove();
    trim?.remove();
  };
}

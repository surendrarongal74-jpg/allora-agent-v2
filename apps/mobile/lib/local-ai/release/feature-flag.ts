/**
 * Whether local AI shows anywhere in the app. On in development builds; in release builds only when
 * the build sets `EXPO_PUBLIC_LOCAL_AI=on`, so production stays off until it is switched on.
 */
export function localAiFlag({ dev, setting }: { dev: boolean; setting: string | undefined }) {
  const value = setting?.trim().toLowerCase();
  if (value === "on") return true;
  if (value === "off") return false;
  return dev;
}

export function localAiEnabled(): boolean {
  return localAiFlag({
    dev: typeof __DEV__ !== "undefined" && __DEV__,
    setting: typeof process === "undefined" ? undefined : process.env.EXPO_PUBLIC_LOCAL_AI,
  });
}

import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useRef } from "react";
import { Image, Text, View } from "react-native";
import { mobileTokens, resolveMobileAppearance } from "../../lib/appearance/appearance";
import { BUBBLE_RADIUS, glassBrand, glassSurfaceStyle } from "../../lib/appearance/glass";
import { useAppForeground } from "../../lib/platform/app-foreground";
import { rpcQuery } from "../../lib/query/query";
import { GlassSurface } from "../native/glass-surface";
import { PopIn } from "../ui/enter-animation";
import { LiquidPressable } from "../ui/liquid-pressable";
import { LiveDot } from "./browser-live-card";

/** How often the card's still of the computer screen is taken again while someone watches it. */
export const COMPUTER_VIEW_REFRESH_MS = 1500;

/** Reads the bot's computer screen again every `everyMs` while `enabled`. */
export function useComputerLiveImage(botId: string, enabled: boolean, everyMs: number) {
  const read = useQuery({
    ...rpcQuery("computer/preview", { botId }),
    enabled: enabled && Boolean(botId),
    refetchInterval: enabled ? everyMs : false,
    retry: false,
    gcTime: 0,
  });
  const data = read.data as { image?: string | null } | undefined;
  // Keep the last frame on screen while a refresh comes back empty or slow.
  const last = useRef<string | null>(null);
  if (data?.image) last.current = data.image;
  return { image: last.current, failed: read.isError };
}

/**
 * The bot's computer, live, while the bot is using it: a still of the desktop refreshed every
 * second or two, that opens the full computer screen when tapped.
 */
export function ComputerLiveCard({
  botId,
  name,
  step,
}: {
  botId: string;
  name?: string;
  step?: string | null;
}) {
  const { t } = useLingui();
  const tokens = mobileTokens();
  const router = useRouter();
  const foreground = useAppForeground();
  const { image, failed } = useComputerLiveImage(botId, foreground, COMPUTER_VIEW_REFRESH_MS);
  if (failed && !image) return null;
  const open = () => router.push({ pathname: "/computer", params: { botId, name } });
  return (
    <PopIn style={{ marginTop: 12, maxWidth: 520, width: "100%" }}>
      <View
        testID="computer-live-card"
        style={{
          ...glassSurfaceStyle(tokens, resolveMobileAppearance()),
          borderRadius: BUBBLE_RADIUS,
          paddingHorizontal: 14,
          paddingVertical: 12,
          width: "100%",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <LiveDot />
          <Text style={{ color: tokens.foreground, fontSize: 12, fontWeight: "700" }}>
            {t`Live`}
          </Text>
          <Text numberOfLines={1} style={{ flex: 1, color: tokens.mutedForeground, fontSize: 13 }}>
            {t`Computer`}
          </Text>
        </View>
        <LiquidPressable
          accessibilityRole="button"
          accessibilityLabel={t`Open computer`}
          onPress={open}
        >
          {image ? (
            <Image
              source={{ uri: image }}
              accessibilityIgnoresInvertColors
              resizeMode="contain"
              style={{
                marginTop: 8,
                width: "100%",
                aspectRatio: 16 / 10,
                maxHeight: 360,
                borderRadius: 14,
                backgroundColor: tokens.background,
              }}
            />
          ) : (
            <View
              style={{
                marginTop: 8,
                width: "100%",
                aspectRatio: 16 / 10,
                borderRadius: 14,
                backgroundColor: tokens.background,
                opacity: 0.6,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>
                {t`Connecting to the screen…`}
              </Text>
            </View>
          )}
        </LiquidPressable>
        <View style={{ marginTop: 8, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text numberOfLines={1} style={{ flex: 1, color: tokens.foreground, fontSize: 13 }}>
            {step ?? ""}
          </Text>
          <LiquidPressable accessibilityRole="button" onPress={open}>
            <GlassSurface
              tint={glassBrand.fill}
              style={{ borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 }}
              fallbackStyle={{ backgroundColor: glassBrand.fill }}
            >
              <Text style={{ color: glassBrand.foreground, fontSize: 13, fontWeight: "600" }}>
                {t`Open computer`}
              </Text>
            </GlassSurface>
          </LiquidPressable>
        </View>
      </View>
    </PopIn>
  );
}

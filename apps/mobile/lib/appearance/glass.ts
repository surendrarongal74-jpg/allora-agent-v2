import type { ColorTokens, ResolvedAppearance } from "@rakazo/ui-tokens";
import { Platform } from "react-native";

/** ALLORA 2.0 glass palette: midnight navy, cool blue glass and readable contrast. */
const lightGlass = {
  background: "#EAF0FF",
  card: "rgba(255, 255, 255, 0.72)",
  muted: "rgba(255, 255, 255, 0.78)",
  glassFill: "rgba(247, 250, 255, 0.82)",
  glassStroke: "rgba(255, 255, 255, 0.94)",
  border: "rgba(35, 58, 104, 0.13)",
  chatUser: "rgba(184, 58, 10, 0.95)",
  chatUserForeground: "#FFFFFF",
} as const satisfies Partial<ColorTokens>;

const darkGlass = {
  background: "#17264F",
  card: "rgba(34, 50, 88, 0.78)",
  muted: "rgba(255, 255, 255, 0.085)",
  glassFill: "rgba(31, 46, 82, 0.76)",
  glassStroke: "rgba(222, 231, 255, 0.18)",
  border: "rgba(222, 231, 255, 0.11)",
  chatUser: "rgba(184, 58, 10, 0.94)",
  chatUserForeground: "#FFFFFF",
} as const satisfies Partial<ColorTokens>;

export function withGlass(tokens: ColorTokens, appearance: ResolvedAppearance): ColorTokens {
  return { ...tokens, ...(appearance === "dark" ? darkGlass : lightGlass) };
}

/** Brand orange belongs to the mascot; teal is reserved for live/active accents. */
export const glassBrand = {
  fill: "#B83A0A",
  foreground: "#FFFFFF",
  accent: "#20C5B1",
} as const;

/** Cool atmospheric gradient shared by the native chat and inbox surfaces. */
export function glassGradient(appearance: ResolvedAppearance) {
  return appearance === "dark"
    ? { stops: ["#263B70", "#1B2C58", "#111D3D"], glow: "#5278D4", glowOpacity: 0.2 }
    : { stops: ["#DDE7FF", "#EAF0FF", "#F7F9FF"], glow: "#7395E8", glowOpacity: 0.32 };
}

/** Specular rim: a subtle cool highlight instead of a bright white outline. */
export function glassRim(appearance: ResolvedAppearance) {
  return appearance === "dark"
    ? { bright: "rgba(222, 231, 255, 0.25)", faint: "rgba(222, 231, 255, 0.07)" }
    : { bright: "rgba(255, 255, 255, 0.96)", faint: "rgba(35, 58, 104, 0.12)" };
}

/** Frosted surface with a restrained specular edge. */
export function glassSurfaceStyle(tokens: ColorTokens, appearance: ResolvedAppearance) {
  const rim = glassRim(appearance);
  return {
    backgroundColor: tokens.muted,
    borderWidth: 1,
    borderColor: rim.faint,
    borderTopColor: rim.bright,
    borderLeftColor: rim.bright,
    ...glassShadow(appearance),
  } as const;
}

export function glassShadow(appearance: ResolvedAppearance) {
  return Platform.OS === "ios"
    ? ({
        shadowColor: appearance === "dark" ? "#050B1B" : "#38548D",
        shadowOpacity: appearance === "dark" ? 0.32 : 0.1,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: 7 },
      } as const)
    : ({} as const);
}

export const BUBBLE_RADIUS = 22;

/** Assistant replies use glass; user messages retain the recognizable ALLORA orange. */
export function chatBubbleStyle(
  outgoing: boolean,
  tokens: ColorTokens,
  appearance: ResolvedAppearance,
) {
  if (!outgoing) return glassSurfaceStyle(tokens, appearance);
  return {
    backgroundColor: tokens.chatUser,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.06)",
    borderTopColor: "rgba(255, 255, 255, 0.32)",
    borderLeftColor: "rgba(255, 255, 255, 0.18)",
    ...glassShadow(appearance),
  } as const;
}

export const glassLight = "#FFFFFF";

export function tokensAppearance(tokens: Pick<ColorTokens, "foreground">): ResolvedAppearance {
  return tokens.foreground.toUpperCase().startsWith("#FFF") ? "dark" : "light";
}

/** Kept for appearance.ts, which registers its resolver here; the glass palette reads no live appearance. */
export function registerAppearanceResolver(_resolve: () => ResolvedAppearance) {}

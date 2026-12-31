import type { ResolvedAppearance } from "@rakazo/ui-tokens";

/**
 * Companion surfaces are deliberately mobile-scoped. Shared ui-tokens remain untouched so
 * web and desktop retain their existing visual contract.
 */
export const companionPalette = {
  light: {
    canvas: "#F6F8F5",
    surface: "#FFFFFF",
    surfaceSoft: "#EEF5F0",
    mint: "#DDEFE7",
    teal: "#174B48",
    ink: "#172522",
    muted: "#687873",
    border: "#E1E9E4",
    selected: "#E5F1EB",
    orange: "#F47735",
  },
  dark: {
    canvas: "#101B1A",
    surface: "#172523",
    surfaceSoft: "#1D302D",
    mint: "#29433C",
    teal: "#A9D5C7",
    ink: "#F1F6F2",
    muted: "#A0B2AA",
    border: "#2B403B",
    selected: "#203A33",
    orange: "#FF965D",
  },
} as const;

export function companionColors(appearance: ResolvedAppearance) {
  return companionPalette[appearance];
}

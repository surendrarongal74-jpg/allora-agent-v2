import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet } from "react-native";
import { mobileTokens, resolveMobileAppearance } from "../../../lib/appearance/appearance";
import { companionColors } from "../../../lib/appearance/companion-palette";
import { glassShadow, tokensAppearance } from "../../../lib/appearance/glass";
import { HEADER_CONTROL_SIZE } from "../../../lib/native/native-controls";

export function createThreadHeaderStyles() {
  const tokens = mobileTokens();
  const shadow = glassShadow(tokensAppearance(tokens));
  const companion = companionColors(resolveMobileAppearance());
  return StyleSheet.create({
    titleCapsule: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      maxWidth: 220,
      minHeight: HEADER_CONTROL_SIZE,
      paddingStart: 14,
      paddingEnd: 10,
      borderRadius: 999,
    },
    titleCapsuleFill: {
      backgroundColor: companion.surface,
      ...shadow,
    },
    title: {
      // A long name gives way to the avatars beside it and ends in "…".
      flexShrink: 1,
      ...typeScale.cardTitle,
      color: tokens.foreground,
    },
    headerActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    circleButton: {
      flex: 1,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
    },
    composerFill: {
      // The web composer bar: a 1px border round a card fill (dark) or the page (light).
      borderWidth: 1,
      borderColor: companion.border,
      backgroundColor: companion.surface,
    },
  });
}

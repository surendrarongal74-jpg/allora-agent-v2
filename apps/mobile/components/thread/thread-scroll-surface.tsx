import type { ReactElement } from "react";
import { View } from "react-native";
import { ScrollViewMarker } from "react-native-screens/experimental";
import { mobileTokens, resolveMobileAppearance } from "../../lib/appearance/appearance";
import { companionColors } from "../../lib/appearance/companion-palette";
import { iosAtLeast } from "../../lib/native/native-controls";
import { threadScrollEdgeEffects } from "../../lib/thread/scroll/thread-edges";

/** Key this with its single scroll child: the marker configures native edges on mount. */
export function ThreadScrollSurface({ children }: { children: ReactElement }) {
  const tokens = mobileTokens();
  const companion = companionColors(resolveMobileAppearance());
  const surfaceStyle = { flex: 1, backgroundColor: companion.canvas ?? tokens.background };
  if (!iosAtLeast(26)) return <View style={surfaceStyle}>{children}</View>;
  // Screen options only find the first descendant chain and miss later scroll mounts.
  // The marker targets this scroll view directly; hidden edges persist through keyboard layout.
  return (
    <ScrollViewMarker style={surfaceStyle} scrollEdgeEffects={threadScrollEdgeEffects}>
      {children}
    </ScrollViewMarker>
  );
}

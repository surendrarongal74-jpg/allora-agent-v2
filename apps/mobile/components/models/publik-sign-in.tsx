import { useCallback, useRef } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

const PUBLIK_ORIGIN = "https://publikhq.com";

function isHttpsNavigation(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function isPublikDone(value: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === PUBLIK_ORIGIN && url.pathname.startsWith("/embed/done");
  } catch {
    return false;
  }
}

/**
 * Keeps the account-claim flow inside ALLORA instead of switching to the system browser.
 * The caller has already validated the initial URL as a publik claim URL.
 */
export function openPublikSignIn(url: string): Promise<"done" | "closed"> {
  return new Promise((resolve) => {
    // This module is mounted by a tiny host below; use a module-level resolver so
    // the modal can be presented without putting a URL or callback in navigation state.
    activeRequest = { url, resolve };
    notifyRequestChanged?.();
  });
}

type Request = { url: string; resolve: (result: "done" | "closed") => void };
let activeRequest: Request | null = null;
let notifyRequestChanged: (() => void) | null = null;

/** Mount once near the settings screen's application root. */
export function PublikSignInHost() {
  const [, refresh] = useRefresher();
  const request = activeRequest;
  const ended = useRef(false);

  const finish = useCallback((result: "done" | "closed") => {
    if (ended.current || !activeRequest) return;
    ended.current = true;
    const current = activeRequest;
    activeRequest = null;
    notifyRequestChanged = null;
    current.resolve(result);
    refresh();
  }, [refresh]);

  if (!request) {
    notifyRequestChanged = refresh;
    return null;
  }

  notifyRequestChanged = refresh;
  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={() => finish("closed")}>
      <SafeAreaView style={styles.screen}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" onPress={() => finish("closed")} hitSlop={10}>
            <Text style={styles.close}>Close</Text>
          </Pressable>
        </View>
        <WebView
          source={{ uri: request.url }}
          incognito
          sharedCookiesEnabled={false}
          setSupportMultipleWindows={false}
          originWhitelist={["https://*"]}
          onShouldStartLoadWithRequest={(navigation) => isHttpsNavigation(navigation.url)}
          onNavigationStateChange={(navigation) => {
            if (!navigation.loading && isPublikDone(navigation.url)) finish("done");
          }}
          onError={() => undefined}
        />
      </SafeAreaView>
    </Modal>
  );
}

function useRefresher(): [number, () => void] {
  const React = require("react") as typeof import("react");
  return React.useReducer((value: number) => value + 1, 0);
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#fff" },
  header: { minHeight: 52, alignItems: "flex-end", justifyContent: "center", paddingHorizontal: 20 },
  close: { fontSize: 16, fontWeight: "600", color: "#222" },
});

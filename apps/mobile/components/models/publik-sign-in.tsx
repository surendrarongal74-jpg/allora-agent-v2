import { useCallback, useRef, useSyncExternalStore } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

const PUBLIK_ORIGIN = "https://publikhq.com";

type Result = "done" | "closed";
type Request = { url: string; resolve: (result: Result) => void };
let activeRequest: Request | null = null;
const listeners = new Set<() => void>();

function publish(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): Request | null {
  return activeRequest;
}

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

/** Keeps publik account claiming inside ALLORA, without putting URLs in navigation state. */
export function openPublikSignIn(url: string): Promise<Result> {
  return new Promise((resolve) => {
    if (activeRequest) {
      activeRequest.resolve("closed");
    }
    activeRequest = { url, resolve };
    publish();
  });
}

/** Mount once in the settings route while a publik sign-in may be requested. */
export function PublikSignInHost() {
  const request = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const ended = useRef<Request | null>(null);

  const finish = useCallback((result: Result) => {
    if (!request || ended.current === request) return;
    ended.current = request;
    if (activeRequest === request) activeRequest = null;
    request.resolve(result);
    publish();
  }, [request]);

  if (!request) return null;

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={() => finish("closed")}
    >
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
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#fff" },
  header: {
    minHeight: 52,
    alignItems: "flex-end",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  close: { fontSize: 16, fontWeight: "600", color: "#222" },
});

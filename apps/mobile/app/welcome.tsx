import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import MASCOT from "../assets/mascot.png";
import { hapticImpact } from "../lib/native/haptics";


const LINES = [
  "Hi, I'm ALLORA — your AI companion.",
  "Hehe, that tickles!",
  "Let's chat, create, explore and get things done.",
  "Ready when you are. Tap Continue!",
];

/**
 * First screen a new user sees: the ALLORA mascot floats, blinks, leans toward a drag,
 * hops when tapped and says something new, then a small Continue button to sign in.
 */
export default function Welcome() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const size = Math.min(width * 0.68, 300);
  const [line, setLine] = useState(0);

  const float = useSharedValue(0);
  const lean = useSharedValue(0);
  const tilt = useSharedValue(0);
  const hop = useSharedValue(0);
  const squash = useSharedValue(1);
  const blink = useSharedValue(0);

  useEffect(() => {
    float.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.quad) }),
        withTiming(0, { duration: 1500, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );
    blink.value = withRepeat(
      withSequence(
        withDelay(2600, withTiming(1, { duration: 80 })),
        withTiming(0, { duration: 110 }),
      ),
      -1,
      false,
    );
  }, [float, blink]);

  const pan = Gesture.Pan()
    .onChange((event) => {
      lean.value = Math.max(-25, Math.min(25, lean.value + event.changeX * 0.15));
      tilt.value = Math.max(-20, Math.min(20, tilt.value - event.changeY * 0.12));
    })
    .onFinalize(() => {
      lean.value = withSpring(0, { damping: 6 });
      tilt.value = withSpring(0, { damping: 6 });
    });

  const tap = Gesture.Tap()
    .runOnJS(true)
    .onEnd(() => {
      hapticImpact();
      squash.value = withSequence(withTiming(0.86, { duration: 90 }), withSpring(1, { damping: 4 }));
      hop.value = withSequence(
        withTiming(-46, { duration: 220, easing: Easing.out(Easing.quad) }),
        withSpring(0, { damping: 5 }),
      );
      setLine((current) => (current + 1) % LINES.length);
    });

  const bodyStyle = useAnimatedStyle(() => ({
    transform: [
      { perspective: 700 },
      { translateY: hop.value + interpolate(float.value, [0, 1], [0, -12]) },
      { rotateY: `${lean.value}deg` },
      { rotateX: `${tilt.value}deg` },
      { rotateZ: `${lean.value * 0.4}deg` },
      { scaleX: 2 - squash.value },
      { scaleY: squash.value },
    ],
  }));
  const shadowStyle = useAnimatedStyle(() => ({
    opacity: interpolate(float.value, [0, 1], [0.45, 0.25]) + hop.value / 200,
    transform: [{ scaleX: interpolate(float.value, [0, 1], [1, 0.85]) + hop.value / 200 }],
  }));
  const lidStyle = useAnimatedStyle(() => ({
    opacity: blink.value > 0.05 ? 1 : 0,
    transform: [{ scaleY: blink.value }],
  }));

  const eye = (cx: number, cy: number, color: string) => (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: size * (cx - 0.045),
          top: size * 1.033 * (cy - 0.05),
          width: size * 0.09,
          height: size * 1.033 * 0.1,
          borderRadius: size * 0.05,
          backgroundColor: color,
        },
        lidStyle,
      ]}
    />
  );

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.stage}>
        <Animated.View key={line} entering={FadeIn.duration(250)} style={styles.bubble}>
          {line === 0 ? <Typed text={LINES[0]} /> : <Text style={styles.greeting}>{LINES[line]}</Text>}
        </Animated.View>
        <GestureDetector gesture={Gesture.Simultaneous(pan, tap)}>
          <Animated.View style={[{ width: size, height: size * 1.033 }, bodyStyle]}>
            <Image source={MASCOT} style={{ width: size, height: size * 1.033 }} resizeMode="contain" />
            {eye(0.393, 0.396, "#FC6B03")}
            {eye(0.606, 0.39, "#FD9116")}
          </Animated.View>
        </GestureDetector>
        <Animated.View style={[styles.shadow, { width: size * 0.55 }, shadowStyle]} />
        <Animated.Text entering={FadeIn.delay(2200).duration(600)} style={styles.hint}>
          Tap or drag me
        </Animated.Text>
      </View>
      <Animated.View entering={FadeInDown.delay(1800).duration(500)} style={styles.footer}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace("/sign-in")}
          style={({ pressed }) => [styles.continue, pressed && { opacity: 0.75 }]}
        >
          <Text style={styles.continueText}>Continue</Text>
        </Pressable>
      </Animated.View>
    </SafeAreaView>
  );
}

function Typed({ text }: { text: string }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (shown >= text.length) return;
    const timer = setTimeout(() => setShown((count) => count + 1), shown === 0 ? 500 : 38);
    return () => clearTimeout(timer);
  }, [shown, text]);
  return (
    <Text accessibilityLabel={text} style={styles.greeting}>
      {text.slice(0, shown)}
      <Text style={styles.caret}>{shown < text.length ? "▍" : ""}</Text>
    </Text>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#EAF4EE" },
  stage: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 28 },
  center: { alignItems: "center", justifyContent: "center" },
  bubble: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 10,
    marginBottom: 22,
    maxWidth: 320,
  },
  shadow: { height: 14, borderRadius: 999, backgroundColor: "#000000", marginTop: 6 },
  greeting: {
    color: "#174B48",
    fontSize: 19,
    fontWeight: "700",
    textAlign: "center",
    lineHeight: 26,
  },
  caret: { color: "#F47735" },
  hint: { marginTop: 8, color: "#688078", fontSize: 13 },
  footer: { alignItems: "center", paddingBottom: 28 },
  continue: {
    backgroundColor: "#F47735",
    paddingHorizontal: 28,
    paddingVertical: 11,
    borderRadius: 999,
  },
  continueText: { color: "#FFFFFF", fontSize: 15, fontWeight: "600" },
});
